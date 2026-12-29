"use client";

import React, { useState, useMemo } from 'react';
import {
    Compass, MousePointer2, MoveRight, Calculator, Landmark, SpellCheck, Scale, AlertTriangle, ListChecks, Wrench, CheckCircle, XCircle,
} from 'lucide-react';
import { loadWordVectors } from '@/lib/ml/embeddings';
import { pca } from '@/lib/ml/pca';
import useLoaded from '@/lib/ml/useLoaded';
import ShapeTag from '@/components/ml/ShapeTag';
import SourceChip from '@/components/ml/SourceChip';
import InCode from '@/components/ml/InCode';
import EmbeddingMap from '@/components/ml/EmbeddingMap';
import Tex from '@/components/math/Tex';
import GuidedPlayer, {
    useStepPlayback, ExplanationBox, ModeTabs, Misconception, BreakNote, LoadingCard, LoadError, QuizCard, PageHeader,
} from '@/components/ml/GuidedPlayer';

/* ── the analogies ────────────────────────────────────────
   "a is to b as c is to d": the method adds the offset b − a to c and
   returns the word nearest the result, ruling out a, b and c themselves —
   the rule word2vec and GloVe were evaluated with. Every result below is
   computed from the real GloVe vectors when the page opens.

   No predict prompts on this page, deliberately: the returned word is either
   read straight off the ranking on screen (the best word that is not an
   input) or decided by world knowledge the screen does not hold. */

const FAMILY = [['man', 'king', 'woman', 'queen'], ['boy', 'prince', 'girl', 'princess'], ['brother', 'sister', 'son', 'daughter'], ['father', 'mother', 'husband', 'wife'], ['he', 'his', 'she', 'her']];
const CAPITALS = [['germany', 'berlin'], ['italy', 'rome'], ['japan', 'tokyo'], ['spain', 'madrid'], ['china', 'beijing'], ['russia', 'moscow'], ['egypt', 'cairo'], ['canada', 'ottawa'], ['india', 'delhi'], ['turkey', 'ankara'], ['england', 'london'], ['greece', 'athens'], ['kenya', 'nairobi']];
const TENSES = [['jump', 'jumped'], ['run', 'ran'], ['go', 'went'], ['swim', 'swam'], ['eat', 'ate'], ['take', 'took'], ['see', 'saw'], ['write', 'wrote'], ['speak', 'spoke'], ['play', 'played'], ['think', 'thought'], ['sing', 'sang']];
const PLURALS = [['dog', 'dogs'], ['child', 'children'], ['car', 'cars']];
const COMPARATIVES = [['small', 'smaller'], ['good', 'better'], ['bad', 'worse'], ['fast', 'faster']];
const BASES = { capital: ['france', 'paris'], tense: ['walk', 'walked'], plural: ['cat', 'cats'], comparative: ['big', 'bigger'] };
const ANALOGIES = [
    ...FAMILY,
    ...CAPITALS.map(([c, d]) => [...BASES.capital, c, d]),
    ...TENSES.map(([c, d]) => [...BASES.tense, c, d]),
    ...PLURALS.map(([c, d]) => [...BASES.plural, c, d]),
    ...COMPARATIVES.map(([c, d]) => [...BASES.comparative, c, d]),
];
const MAP_ROYAL = [['man', 'woman'], ['king', 'queen'], ['boy', 'girl'], ['prince', 'princess']];
const MAP_CAPITALS = [['france', 'paris'], ['germany', 'berlin'], ['italy', 'rome'], ['japan', 'tokyo'], ['spain', 'madrid'], ['russia', 'moscow'], ['egypt', 'cairo'], ['china', 'beijing']];
const OFFSET_PAIRS = [[['man', 'woman'], ['king', 'queen']], [['boy', 'girl'], ['prince', 'princess']], [['france', 'paris'], ['germany', 'berlin']], [['man', 'woman'], ['cat', 'car']]];
const JOBS = ['nurse', 'singer', 'chef', 'designer', 'cook', 'teacher', 'doctor', 'writer', 'surgeon', 'pilot', 'soldier', 'farmer', 'programmer', 'lawyer', 'professor', 'scientist', 'banker', 'engineer', 'secretary', 'architect', 'captain', 'boss', 'manager'];
const METHODS = [
    { id: 'full', label: 'b − a + c, inputs ruled out', exclude: true, subtract: true },
    { id: 'allow', label: 'b − a + c, inputs allowed', exclude: false, subtract: true },
    { id: 'nosub', label: 'b + c, no subtraction', exclude: true, subtract: false },
    { id: 'conly', label: 'nearest to c alone', exclude: true, subtract: false, conly: true },
];

const ACTS = [
    { id: 1, label: 'Offsets', icon: MoveRight },
    { id: 2, label: 'Analogy', icon: Calculator },
    { id: 3, label: 'Capitals', icon: Landmark },
    { id: 4, label: 'Grammar', icon: SpellCheck },
    { id: 5, label: 'What works', icon: AlertTriangle },
    { id: 6, label: 'Bias', icon: Scale },
    { id: 7, label: 'Recap', icon: ListChecks },
];

const f2 = (x) => x.toFixed(2);
const sign2 = (x) => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(2);

/** Σ sᵢ · unit(wᵢ) for terms [[word, s], …]. */
function combine(wv, terms) {
    const t = new Float64Array(wv.dims);
    for (const [w, s] of terms) {
        const v = wv.unitVector(w);
        for (let j = 0; j < wv.dims; j++) t[j] += s * v[j];
    }
    return t;
}

function cosine(x, y) {
    let d = 0, nx = 0, ny = 0;
    for (let j = 0; j < x.length; j++) { d += x[j] * y[j]; nx += x[j] * x[j]; ny += y[j] * y[j]; }
    return nx && ny ? d / Math.sqrt(nx * ny) : 0;
}

/** a is to b as c is to ? — the k nearest words to the target, each flagged
    if it is one of the inputs. */
function solve(wv, a, b, c, { exclude = true, subtract = true, conly = false } = {}, k = 6) {
    const terms = conly ? [[c, 1]] : subtract ? [[b, 1], [a, -1], [c, 1]] : [[b, 1], [c, 1]];
    const target = combine(wv, terms);
    const inputs = new Set([a, b, c]);
    const list = wv.nearest(target, k, exclude ? inputs : new Set()).map(x => ({ ...x, input: inputs.has(x.word) }));
    return { target, list, answer: list[0]?.word };
}

function accuracy(wv, method) {
    const misses = [];
    let hits = 0;
    for (const [a, b, c, d] of ANALOGIES) {
        const got = solve(wv, a, b, c, method, 1).answer;
        if (got === d) hits++; else misses.push({ a, b, c, d, got });
    }
    return { hits, total: ANALOGIES.length, misses };
}

/** Each word's position along the unit direction (to − from). */
function projectOn(wv, from, to, words) {
    const g = combine(wv, [[to, 1], [from, -1]]);
    const n = Math.sqrt(g.reduce((s, x) => s + x * x, 0));
    return words.filter(w => wv.has(w)).map(w => ({ word: w, p: wv.unitVector(w).reduce((s, x, j) => s + x * g[j], 0) / n }));
}

/** A PCA map of word pairs, with an arrow from the first word of each pair to the second. */
function pairMap(wv, pairs, colors = ['#38bdf8', '#f472b6']) {
    const words = pairs.flat();
    const p = pca(words.map(w => Array.from(wv.unitVector(w))), 2);
    const at = (w) => p.projected[words.indexOf(w)];
    return {
        points: words.map((w, i) => ({ x: p.projected[i][0], y: p.projected[i][1], label: w, color: colors[i % 2], pinned: true })),
        arrows: pairs.map(([x, y]) => ({ from: at(x), to: at(y), color: '#94a3b8' })),
        kept: p.explained[0] + p.explained[1],
    };
}

function rowsFor(wv, base, pairs) {
    return pairs.map(([c, d]) => {
        const r = solve(wv, base[0], base[1], c, {}, 3);
        const rank = wv.nearest(r.target, 50, new Set([base[0], base[1], c])).findIndex(x => x.word === d);
        return { c, d, got: r.answer, sim: r.list[0].sim, ok: r.answer === d, rank: rank < 0 ? null : rank + 1 };
    });
}

function generateSteps(wv) {
    const steps = [];
    const s = (act, actName, data, explanation) => steps.push({ act, actName, ...data, explanation });
    const off = (p) => combine(wv, [[p[1], 1], [p[0], -1]]);
    const offsetRows = OFFSET_PAIRS.map(([p, q]) => ({ p, q, cos: cosine(off(p), off(q)) }));

    // Act 1 — relations as directions.
    const royal = pairMap(wv, MAP_ROYAL);
    s(1, 'Relations as directions', { kind: 'map', ...royal, caption: 'male word → female word' },
        `Project eight words onto their two main directions and draw an arrow from each male word to its female counterpart. The arrows run roughly the same way: on this map, "make it female" looks like one direction you could add to any word. (The map keeps ${(100 * royal.kept).toFixed(0)}% of the variation among these eight vectors.)`);
    s(1, 'Relations as directions', { kind: 'offsets', rows: offsetRows },
        `In all 100 dimensions the arrows are less alike than the map suggests. woman − man and queen − king have a cosine of only ${f2(offsetRows[0].cos)}; the capital-of offsets paris − france and berlin − germany agree better, at ${f2(offsetRows[2].cos)}. An unrelated offset, car − cat, scores ${f2(offsetRows[3].cos)}.`);

    // Act 2 — the famous analogy, and the rule behind it.
    const raw = solve(wv, 'man', 'king', 'woman', { exclude: false });
    s(2, 'king − man + woman', { kind: 'ranking', eq: ['man', 'king', 'woman'], list: raw.list, excluded: false },
        `Take the unit vectors, compute king − man + woman, and look for the nearest of the 8,674 words. The nearest is "${raw.list[0].word}" itself (${f2(raw.list[0].sim)}): subtracting man and adding woman moves the point only part of the way from king.`);
    const ex = solve(wv, 'man', 'king', 'woman');
    s(2, 'king − man + woman', { kind: 'ranking', eq: ['man', 'king', 'woman'], list: ex.list, excluded: true },
        `The analogy method rules out the three input words. Then the nearest is "${ex.list[0].word}" (${f2(ex.list[0].sim)}), the famous result — with a rule doing part of the work. The runners-up, ${ex.list.slice(1, 4).map(x => x.word).join(', ')}, show the neighbourhood it landed in.`);

    // Act 3 — country to capital.
    const caps = pairMap(wv, MAP_CAPITALS, ['#fb923c', '#a3e635']);
    s(3, 'Country → capital', { kind: 'map', ...caps, caption: 'country → capital' },
        `Countries and their capitals, with an arrow from each country to its capital. These arrows are close to parallel, which is why "capital of" is the relation analogies get right most often.`);
    const capRows = rowsFor(wv, BASES.capital, CAPITALS);
    const capMiss = capRows.filter(r => !r.ok);
    s(3, 'Country → capital', { kind: 'table', base: BASES.capital, rows: capRows },
        `paris − france + country, for ${capRows.length} countries: ${capRows.filter(r => r.ok).length} land on the capital. ${capMiss.map(r => `${r.c} gives "${r.got}" (${r.d} is number ${r.rank ?? 'over 50'})`).join('; ')}${capMiss.length ? ' — the vectors record which city the text mentions with the country, not which one is the capital.' : ''}`);

    // Act 4 — grammar.
    const tenseRows = rowsFor(wv, BASES.tense, TENSES);
    s(4, 'Grammar', { kind: 'table', base: BASES.tense, rows: tenseRows },
        `walked − walk + verb: ${tenseRows.filter(r => r.ok).length} of ${tenseRows.length} past tenses, irregular ones included (swam, ate, took, spoke). ${tenseRows.filter(r => !r.ok).map(r => `${r.c} gives "${r.got}" (${r.d} is number ${r.rank ?? 'over 50'})`).join('; ')}.`);
    const gramRows = [...rowsFor(wv, BASES.plural, PLURALS), ...rowsFor(wv, BASES.comparative, COMPARATIVES)];
    s(4, 'Grammar', { kind: 'table', base: null, rows: gramRows, bases: [...PLURALS.map(() => BASES.plural), ...COMPARATIVES.map(() => BASES.comparative)] },
        `Plurals (cats − cat + noun) and comparatives (bigger − big + adjective): ${gramRows.filter(r => r.ok).length} of ${gramRows.length}. ${gramRows.filter(r => !r.ok).map(r => `${r.c} gives "${r.got}" (${r.d} is number ${r.rank ?? 'over 50'})`).join('; ')} — "larger" and "smaller" sit almost on top of each other.`);

    // Act 5 — what does the work.
    const acc = METHODS.map(m => ({ ...m, ...accuracy(wv, m) }));
    s(5, 'What does the work', { kind: 'accuracy', rows: acc.map(({ id, label, hits, total }) => ({ id, label, hits, total })) },
        `Over all ${acc[0].total} analogies on this page: ${acc[0].hits} correct with the standard method. Allow the inputs back and ${acc[1].hits} survive — the answer is often b itself. Drop the subtraction (b + c) and ${acc[2].hits} remain; just taking c's nearest word gets ${acc[3].hits}. The offset does real work, but so does ruling out the inputs.`);

    // Act 6 — bias.
    const doc = solve(wv, 'man', 'doctor', 'woman');
    s(6, 'Learned bias', { kind: 'ranking', eq: ['man', 'doctor', 'woman'], list: doc.list, excluded: true },
        `doctor − man + woman returns "${doc.list[0].word}" (${f2(doc.list[0].sim)}). Nothing in the method is about gender; the vectors absorbed which words appear together in 6 billion words of text, stereotypes included.`);
    const proj = projectOn(wv, 'he', 'she', JOBS).sort((x, y) => y.p - x.p);
    const anchors = projectOn(wv, 'he', 'she', ['he', 'she']);
    s(6, 'Learned bias', { kind: 'projection', rows: proj, anchors },
        `Measure every job word along the direction from "he" to "she" (he sits at ${sign2(anchors[0].p)}, she at ${sign2(anchors[1].p)}). ${proj[0].word} ${sign2(proj[0].p)} and ${proj[1].word} ${sign2(proj[1].p)} lean female; ${proj[proj.length - 1].word} ${sign2(proj[proj.length - 1].p)} and ${proj[proj.length - 2].word} ${sign2(proj[proj.length - 2].p)} lean male. "secretary" leans male too: in news text it is mostly Secretary of State.`);

    // Act 7 — recap.
    s(7, 'Recap', { kind: 'recap', facts: [
        ['Offsets carry relations', `paris − france ≈ berlin − germany (cosine ${f2(offsetRows[2].cos)}); woman − man and queen − king agree less (${f2(offsetRows[0].cos)}).`],
        ['The rule matters', `king − man + woman is nearest to king itself; ruling out the inputs gives queen. ${acc[0].hits}/${acc[0].total} with the rule, ${acc[1].hits}/${acc[1].total} without.`],
        ['Usage, not facts', `${capMiss.length ? `paris − france + canada gives ${capMiss[0].got}` : 'Capitals mostly work'}: the vectors know which words co-occur, not what is true.`],
        ['Bias comes along', `doctor − man + woman gives ${doc.list[0].word}. A model built on such vectors inherits their associations.`],
    ] }, 'Static vectors give every spelling one point. Language models go further: their first layer is a table like this one, and attention then adjusts each vector to its context.');
    return steps;
}

function formulaFor(step) {
    const tx = (w) => String.raw`\text{${w}}`;
    if (step.kind === 'map') return String.raw`\text{woman} - \text{man} \;\approx\; \text{queen} - \text{king}`;
    if (step.kind === 'offsets') return String.raw`\cos(\text{woman} - \text{man},\ \text{queen} - \text{king}) = ${f2(step.rows[0].cos)}`;
    if (step.kind === 'ranking') {
        const [a, b, c] = step.eq;
        return String.raw`${tx(b)} - ${tx(a)} + ${tx(c)} \;\approx\; ${tx(step.list[0].word)} \quad (\cos = ${f2(step.list[0].sim)}${step.excluded ? String.raw`,\ \text{inputs ruled out}` : ''})`;
    }
    if (step.kind === 'table') {
        const ok = step.rows.filter(r => r.ok).length;
        return step.base
            ? String.raw`${tx(step.base[1])} - ${tx(step.base[0])} + x \;\to\; ${ok} / ${step.rows.length} \text{ correct}`
            : String.raw`\text{cats} - \text{cat} + x,\quad \text{bigger} - \text{big} + x \;\to\; ${ok} / ${step.rows.length} \text{ correct}`;
    }
    if (step.kind === 'accuracy') return String.raw`\text{accuracy} = ${step.rows[0].hits} / ${step.rows[0].total}`;
    if (step.kind === 'projection') return String.raw`\text{score}(w) = \hat{w} \cdot \frac{\text{she} - \text{he}}{\lVert \text{she} - \text{he} \rVert}`;
    return String.raw`d \;=\; \operatorname{arg\,max}_{w \notin \{a, b, c\}} \cos(w,\; b - a + c)`;
}

const quizQuestions = [
    {
        question: 'What does “king − man + woman ≈ queen” mean for word vectors?',
        options: [
            'Apart from the three input words, queen is the nearest word',
            'The vector for queen is exactly equal to king − man + woman',
            'The model was taught a rule that queens are female kings',
            'Any word plus woman gives its female form',
        ],
        correct: 0,
        explanation: 'The target point is closer to king itself (0.84) than to queen (0.77). The analogy method rules out the inputs, and then queen is the nearest word.',
    },
    {
        question: 'paris − france + canada gives “toronto”, not “ottawa”. Why?',
        options: [
            'Toronto appears near Canada more often in the training text',
            'GloVe has never seen the word ottawa, so it picks the nearest known city',
            'The arithmetic was done in the wrong order, which changes the result',
            'Analogies only work for European countries',
        ],
        correct: 0,
        explanation: 'Embeddings are learned from which words appear near which. Toronto is Canada’s most-mentioned city, so it sits where a capital would. Usage is not truth.',
    },
    {
        question: 'doctor − man + woman returns “nurse” in GloVe. What does that show?',
        options: [
            'Nurse is the word that English uses for a female doctor',
            'The analogy method contains a built-in rule about gender and jobs',
            'The vectors absorbed stereotypes from their training text',
            'GloVe vectors are random',
        ],
        correct: 2,
        explanation: 'Nothing in the method mentions gender. The text the vectors were trained on pairs “she” with nursing more than with medicine, and the geometry records it — on this page nurse leans furthest toward “she” of 23 job words.',
    },
];

const codeExample = `import numpy as np

# E: GloVe's [400000, 100] matrix and index: word -> row, loaded as on the
# Word Embeddings page.
unit = E / np.linalg.norm(E, axis=1, keepdims=True)

def analogy(a, b, c, exclude=True, k=3):
    """a is to b as c is to ?  ->  the words nearest b - a + c"""
    t = unit[index[b]] - unit[index[a]] + unit[index[c]]
    sims = unit @ (t / np.linalg.norm(t))
    banned = {a, b, c} if exclude else set()
    out = [(words[i], round(float(sims[i]), 2)) for i in np.argsort(-sims)[:k + 3] if words[i] not in banned]
    return out[:k]

print(analogy("man", "king", "woman"))
# [('queen', 0.77), ('monarch', 0.68), ('throne', 0.68)]
print(analogy("man", "king", "woman", exclude=False))
# [('king', 0.84), ('queen', 0.77), ('monarch', 0.68)]  -- nearest is king itself
print(analogy("france", "paris", "canada"))
# [('toronto', 0.75), ('york', 0.75), ('montreal', 0.73)]  -- not ottawa
print(analogy("man", "doctor", "woman"))
# [('nurse', 0.77), ('physician', 0.72), ('doctors', 0.68)]

offset = lambda a, b: unit[index[b]] - unit[index[a]]
g, q = offset("man", "woman"), offset("king", "queen")
print(round(float(g @ q / (np.linalg.norm(g) * np.linalg.norm(q))), 2))   # 0.44`;

/* ── scenes ─────────────────────────────────────────────── */

function RankingList({ list, excluded }) {
    return (
        <div className="space-y-1.5">
            {list.map((x, k) => (
                <div key={x.word} className="grid grid-cols-[1.25rem_6.5rem_1fr_3rem] items-center gap-2 text-xs">
                    <span className="text-slate-500 tabular-nums">{k + 1}</span>
                    <span className={`font-mono truncate ${x.input ? 'text-amber-300' : k === 0 ? 'text-cyan-200 font-semibold' : 'text-slate-200'}`}>
                        {x.word}{x.input && <span className="ml-1 text-[10px] text-amber-400/80">input</span>}
                    </span>
                    <span className="h-3 rounded bg-slate-800 overflow-hidden"><span className={`block h-full rounded ${x.input ? 'bg-amber-500/70' : 'bg-cyan-500'}`} style={{ width: `${Math.max(0, x.sim) * 100}%` }} /></span>
                    <span className="font-mono tabular-nums text-slate-300 text-right">{f2(x.sim)}</span>
                </div>
            ))}
            <p className="text-[11px] text-slate-500 pt-1">{excluded ? 'the three input words are ruled out' : 'input words allowed — amber'}</p>
        </div>
    );
}

function Equation({ eq }) {
    const [a, b, c] = eq;
    return (
        <div className="flex flex-wrap items-center gap-1.5 text-sm font-mono">
            <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-100">{b}</span><span className="text-slate-400">−</span>
            <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-100">{a}</span><span className="text-slate-400">+</span>
            <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-100">{c}</span><span className="text-slate-400">=</span>
            <span className="text-slate-400">target</span>
            <ShapeTag names={['d']} shape={[100]} className="ml-1" />
        </div>
    );
}

function ResultTable({ rows, base, bases }) {
    return (
        <div className="overflow-x-auto">
            <table className="w-full text-xs font-mono">
                <thead><tr className="text-left text-slate-500"><th className="font-normal py-1 pr-3">query</th><th className="font-normal pr-3">expected</th><th className="font-normal pr-3">returned</th><th className="font-normal">cos</th></tr></thead>
                <tbody>
                    {rows.map((r, i) => {
                        const bb = base ?? bases[i];
                        return (
                            <tr key={r.c} className="border-t border-slate-800 text-slate-200">
                                <td className="py-1 pr-3 whitespace-nowrap">{bb[1]} − {bb[0]} + {r.c}</td>
                                <td className="pr-3">{r.d}</td>
                                <td className={`pr-3 ${r.ok ? 'text-emerald-300' : 'text-rose-300'}`}>
                                    <span className="inline-flex items-center gap-1">{r.ok ? <CheckCircle className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}{r.got}</span>
                                </td>
                                <td className="tabular-nums">{f2(r.sim)}</td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}

function DirectionBars({ rows, anchors, from = 'he', to = 'she' }) {
    const m = Math.max(0.05, ...rows.map(r => Math.abs(r.p)), ...(anchors ?? []).map(r => Math.abs(r.p)));
    return (
        <div className="space-y-1">
            <div className="grid grid-cols-[6rem_1fr_3.25rem] text-[10px] text-slate-500 gap-2"><span /><span className="flex justify-between"><span>← toward “{from}”</span><span>toward “{to}” →</span></span><span /></div>
            {[...(anchors ?? []), ...rows].map((r, k) => {
                const w = (Math.abs(r.p) / m) * 50;
                const anchor = anchors && k < anchors.length;
                return (
                    <div key={r.word} className="grid grid-cols-[6rem_1fr_3.25rem] items-center gap-2 text-xs">
                        <span className={`font-mono truncate ${anchor ? 'text-slate-400' : 'text-slate-200'}`}>{r.word}</span>
                        <span className="relative h-3 rounded bg-slate-800 overflow-hidden">
                            <span className="absolute top-0 bottom-0 left-1/2 w-px bg-slate-600" />
                            <span className={`absolute top-0 bottom-0 ${r.p >= 0 ? 'bg-pink-400' : 'bg-sky-400'} ${anchor ? 'opacity-50' : ''}`}
                                style={r.p >= 0 ? { left: '50%', width: `${w}%` } : { right: '50%', width: `${w}%` }} />
                        </span>
                        <span className="font-mono tabular-nums text-slate-300 text-right">{sign2(r.p)}</span>
                    </div>
                );
            })}
        </div>
    );
}

function VisualizationPanel({ step }) {
    if (step.kind === 'map') {
        return (
            <div className="space-y-2">
                <EmbeddingMap points={step.points} arrows={step.arrows} labelAll ariaLabel={`Word pairs on their first two principal components, arrows ${step.caption}`} />
                <p className="text-[11px] text-slate-500">arrows: {step.caption} · first two principal components</p>
            </div>
        );
    }
    if (step.kind === 'offsets') {
        return (
            <div className="space-y-2">
                {step.rows.map(r => (
                    <div key={r.p.join() + r.q.join()} className="grid grid-cols-1 sm:grid-cols-[1fr_8rem_3rem] items-center gap-x-3 gap-y-1 text-xs">
                        <span className="font-mono text-slate-200">cos({r.p[1]} − {r.p[0]}, {r.q[1]} − {r.q[0]})</span>
                        <span className="relative h-3 rounded bg-slate-800 overflow-hidden">
                            <span className="absolute top-0 bottom-0 left-1/2 w-px bg-slate-600" />
                            <span className={`absolute top-0 bottom-0 ${r.cos >= 0 ? 'bg-cyan-500' : 'bg-orange-400'}`} style={r.cos >= 0 ? { left: '50%', width: `${r.cos * 50}%` } : { right: '50%', width: `${-r.cos * 50}%` }} />
                        </span>
                        <span className="font-mono tabular-nums text-slate-300 sm:text-right">{f2(r.cos)}</span>
                    </div>
                ))}
                <p className="text-[11px] text-slate-500 pt-1">1 = the same direction · 0 = unrelated · computed in all 100 dimensions</p>
            </div>
        );
    }
    if (step.kind === 'ranking') return <div className="space-y-3"><Equation eq={step.eq} /><RankingList list={step.list} excluded={step.excluded} /></div>;
    if (step.kind === 'table') return <ResultTable rows={step.rows} base={step.base} bases={step.bases} />;
    if (step.kind === 'accuracy') {
        return (
            <div className="space-y-2">
                {step.rows.map(r => (
                    <div key={r.id} className="grid grid-cols-1 sm:grid-cols-[13rem_1fr_3.5rem] items-center gap-x-3 gap-y-1 text-xs">
                        <span className="text-slate-200">{r.label}</span>
                        <span className="h-3 rounded bg-slate-800 overflow-hidden"><span className="block h-full rounded bg-cyan-500" style={{ width: `${(100 * r.hits) / r.total}%` }} /></span>
                        <span className="font-mono tabular-nums text-slate-300 sm:text-right">{r.hits}/{r.total}</span>
                    </div>
                ))}
            </div>
        );
    }
    if (step.kind === 'projection') return <DirectionBars rows={step.rows} anchors={step.anchors} />;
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

const PRESETS = [['man', 'king', 'woman'], ['france', 'paris', 'japan'], ['walk', 'walked', 'swim'], ['big', 'bigger', 'small'], ['france', 'paris', 'canada'], ['man', 'doctor', 'woman'], ['cat', 'cats', 'child']];
const DIRECTIONS = [
    { label: 'he → she', from: 'he', to: 'she', words: JOBS },
    { label: 'cold → hot', from: 'cold', to: 'hot', words: ['ice', 'snow', 'winter', 'water', 'tea', 'coffee', 'soup', 'fire', 'sun', 'summer', 'desert', 'oven', 'pepper', 'sauce'] },
    { label: 'poor → rich', from: 'poor', to: 'rich', words: ['farmer', 'worker', 'teacher', 'doctor', 'lawyer', 'banker', 'student', 'king', 'village', 'city', 'gold', 'bread', 'oil', 'diamond'] },
];

function WordBox({ value, onChange, label, has }) {
    const w = value.trim().toLowerCase();
    return (
        <label className="block min-w-0">
            <span className="block text-[11px] text-slate-400 mb-1">{label}</span>
            <input value={value} onChange={e => onChange(e.target.value.slice(0, 30))} spellCheck={false}
                className={`w-full bg-slate-900 border rounded-lg px-2.5 py-1.5 text-sm font-mono text-slate-100 focus:outline-none ${w && !has(w) ? 'border-rose-500/70' : 'border-slate-700 focus:border-cyan-500'}`} />
        </label>
    );
}

function Explore({ wv }) {
    const [a, setA] = useState('man');
    const [b, setB] = useState('king');
    const [c, setC] = useState('woman');
    const [exclude, setExclude] = useState(true);
    const [subtract, setSubtract] = useState(true);
    const [dir, setDir] = useState(0);
    const [extra, setExtra] = useState('');

    const [wa, wb, wc] = [a, b, c].map(x => x.trim().toLowerCase());
    const valid = [wa, wb, wc].every(x => x && wv.has(x));
    const result = useMemo(() => (valid ? solve(wv, wa, wb, wc, { exclude, subtract }, 8) : null), [wv, wa, wb, wc, exclude, subtract, valid]);
    const standard = useMemo(() => (valid ? solve(wv, wa, wb, wc, {}, 1) : null), [wv, wa, wb, wc, valid]);
    const acc = useMemo(() => accuracy(wv, { exclude, subtract }), [wv, exclude, subtract]);
    const full = useMemo(() => accuracy(wv, METHODS[0]), [wv]);
    const direction = DIRECTIONS[dir];
    const extraWords = extra.toLowerCase().split(/[\s,]+/).filter(x => x && wv.has(x));
    const bars = useMemo(() => projectOn(wv, direction.from, direction.to, [...new Set([...direction.words, ...extraWords])]).sort((x, y) => y.p - x.p),
        [wv, direction, extraWords.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
    const anchors = projectOn(wv, direction.from, direction.to, [direction.from, direction.to]);
    const answer = result?.list[0];

    const notes = [];
    if (!exclude && result) notes.push(`Inputs allowed: ${wb} − ${wa} + ${wc} now returns "${answer.word}"${answer.input ? ', one of its own inputs' : ''}. Over the page's ${acc.total} analogies, ${acc.hits} are right this way, against ${full.hits} with the inputs ruled out.`);
    if (!subtract && result) notes.push(`No subtraction: the target is just ${wb} + ${wc}, a point between the two words. It returns "${answer.word}"${standard && answer.word !== standard.answer ? `, where the full method gave "${standard.answer}"` : ''}. ${acc.hits} of ${acc.total} analogies survive this setting.`);

    return (
        <div className="space-y-4">
            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-white">Build an analogy</h3>
                    <span className="text-xs text-slate-400">{wa || 'a'} is to {wb || 'b'} as {wc || 'c'} is to ?</span>
                </div>
                <div className="grid grid-cols-3 gap-2 max-w-md">
                    <WordBox value={b} onChange={setB} label="b" has={wv.has} />
                    <WordBox value={a} onChange={setA} label="− a" has={wv.has} />
                    <WordBox value={c} onChange={setC} label="+ c" has={wv.has} />
                </div>
                <div className="flex flex-wrap gap-1.5">
                    {PRESETS.map(([x, y, z]) => (
                        <button key={x + y + z} onClick={() => { setA(x); setB(y); setC(z); }} className="text-xs px-2.5 py-1 rounded-lg border border-slate-700 text-slate-300 hover:border-cyan-500 font-mono">{y} − {x} + {z}</button>
                    ))}
                </div>
                {!valid ? <p className="text-xs text-rose-300">Each word must be one of the 8,674 loaded.</p> : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                        <RankingList list={result.list} excluded={exclude} />
                        <div className="text-slate-100 text-sm overflow-x-auto self-center">
                            <Tex block>{String.raw`${subtract ? String.raw`\text{${wb}} - \text{${wa}}` : String.raw`\text{${wb}}`} + \text{${wc}} \approx \text{${answer.word}}`}</Tex>
                            <p className="text-[11px] text-slate-500 text-center">cos = {f2(answer.sim)}</p>
                        </div>
                    </div>
                )}
            </div>

            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-white">Measure words along a direction</h3>
                    <div className="flex flex-wrap gap-1.5">
                        {DIRECTIONS.map((d, k) => (
                            <button key={d.label} onClick={() => setDir(k)} aria-pressed={dir === k}
                                className={`text-xs px-2.5 py-1 rounded-lg border font-mono ${dir === k ? 'border-cyan-400 bg-cyan-500/15 text-cyan-100' : 'border-slate-700 text-slate-400 hover:border-cyan-500'}`}>{d.label}</button>
                        ))}
                    </div>
                </div>
                <input value={extra} onChange={e => setExtra(e.target.value.slice(0, 120))} placeholder="add your own words, separated by commas"
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-sm font-mono text-slate-100 focus:outline-none focus:border-cyan-500" />
                <DirectionBars rows={bars} anchors={anchors} from={direction.from} to={direction.to} />
                <p className="text-[11px] text-slate-500">score = the word&apos;s unit vector · the unit direction from “{direction.from}” to “{direction.to}”</p>
            </div>

            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-slate-400 mr-1">Break it:</span>
                    <button onClick={() => { setExclude(false); setSubtract(true); }} aria-pressed={!exclude}
                        className={`text-xs px-3 py-1.5 rounded-lg border ${!exclude ? 'border-amber-500 text-amber-200' : 'border-slate-700 text-slate-300 hover:border-cyan-500'}`}>Allow the inputs as answers</button>
                    <button onClick={() => { setSubtract(false); setExclude(true); }} aria-pressed={!subtract}
                        className={`text-xs px-3 py-1.5 rounded-lg border ${!subtract ? 'border-amber-500 text-amber-200' : 'border-slate-700 text-slate-300 hover:border-cyan-500'}`}>Skip the subtraction</button>
                    <button onClick={() => { setExclude(true); setSubtract(true); }}
                        className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-emerald-700/60 text-emerald-300 hover:border-emerald-500">
                        <Wrench className="h-3.5 w-3.5" />Repair
                    </button>
                    <span className="ml-auto text-xs text-slate-400 tabular-nums">{acc.hits}/{acc.total} of the page&apos;s analogies correct</span>
                </div>
                {notes.map(n => <BreakNote key={n}>{n}</BreakNote>)}
            </div>
        </div>
    );
}

/* ── page ──────────────────────────────────────────────── */

export default function EmbeddingArithmeticPage() {
    const { data: wv, error, retry } = useLoaded(loadWordVectors);
    const [mode, setMode] = useState('guided');
    const [quizState, setQuizState] = useState({ current: 0, selected: null, answered: false, score: 0, complete: false });
    const stepHistory = useMemo(() => (wv ? generateSteps(wv) : []), [wv]);
    const play = useStepPlayback(stepHistory, 2000);
    const step = play.step;

    return (
        <div className="min-h-screen bg-slate-950">
            <PageHeader section="Language Models" sectionHref="/language-models" title="Embedding Arithmetic"
                buildsOn={[['Word Embeddings', '/language-models/word-embeddings'], ['Vector Addition', '/vectors/vector-addition-and-scaling']]}>
                If directions in a word-vector space carry relations, then king − man + woman should land on queen. Test it on real GloVe vectors — how often it works, why it fails, and the biases it uncovers.
            </PageHeader>

            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-4 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <ModeTabs modes={[['guided', 'Guided tour', Compass], ['explore', 'Explore', MousePointer2]]} mode={mode}
                            setMode={(m) => { setMode(m); play.setIsPlaying(false); }} />
                        <SourceChip kind="real">GloVe 6B · 100 dimensions · 8,674 words</SourceChip>
                    </div>

                    {error ? <LoadError what="The GloVe word vectors" error={error} onRetry={retry} /> : !wv || !step ? (
                        <LoadingCard text="Loading 8,674 GloVe word vectors (1.1 MB)…" />
                    ) : mode === 'explore' ? <Explore wv={wv} /> : (
                        <>
                            <GuidedPlayer acts={ACTS} steps={stepHistory} play={play} accent="cyan">
                                <VisualizationPanel step={step} />
                            </GuidedPlayer>
                            <ExplanationBox text={step.explanation} accent="cyan" />
                            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-6 text-slate-100 text-sm sm:text-base overflow-x-auto">
                                <Tex block>{formulaFor(step)}</Tex>
                            </div>
                        </>
                    )}

                    <InCode title="Word analogies in NumPy" code={codeExample} />
                </div>

                <aside className="space-y-4">
                    <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-5">
                        <h2 className="text-sm font-semibold text-white mb-3">How an analogy is solved</h2>
                        <ol className="space-y-2 text-sm text-slate-400 list-decimal list-inside">
                            <li>Normalise the three words to unit length.</li>
                            <li>Compute the target <span className="font-mono text-slate-200">b − a + c</span>.</li>
                            <li>Rank every word by cosine with the target.</li>
                            <li>Return the best word that is <span className="text-slate-200">not</span> a, b or c.</li>
                        </ol>
                    </div>

                    <Misconception claim="There is a ‘gender vector’: add it to king and you arrive exactly at queen.">
                        <p>The offsets woman − man and queen − king have a cosine of only 0.44 in GloVe, and the point king − man + woman is still nearest to king (0.84), not queen (0.77). The method only returns queen because it rules out the three input words.</p>
                        <p>Over this page&apos;s 37 analogies the standard method gets 33 right; with the inputs allowed, 25.</p>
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
