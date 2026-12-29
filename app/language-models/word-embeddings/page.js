"use client";

import React, { useState, useMemo } from 'react';
import {
    Compass, MousePointer2, Grid3x3, Ruler, Users, Sparkles, Map as MapIcon, ListChecks, Wrench, Box, Square,
} from 'lucide-react';
import { loadWordVectors } from '@/lib/ml/embeddings';
import { pca } from '@/lib/ml/pca';
import useLoaded from '@/lib/ml/useLoaded';
import { createRng } from '@/lib/random';
import Heatmap from '@/components/ml/Heatmap';
import ShapeTag from '@/components/ml/ShapeTag';
import SourceChip from '@/components/ml/SourceChip';
import InCode from '@/components/ml/InCode';
import EmbeddingMap from '@/components/ml/EmbeddingMap';
import Tex from '@/components/math/Tex';
import Plane2D, { Vector, Label } from '@/components/math/Plane2D';
import Scene3D from '@/components/math/Scene3D';
import ParamSlider from '@/components/math/ParamSlider';
import GuidedPlayer, {
    useStepPlayback, ExplanationBox, ModeTabs, Misconception, BreakNote, LoadingCard, LoadError, QuizCard, PageHeader,
} from '@/components/ml/GuidedPlayer';
import { usePredict, PredictPrompt } from '@/components/PredictStep';

/* ── what the page measures ───────────────────────────────
   Every number comes from the real GloVe vectors (100 dimensions, 8,674 of
   the most frequent English words), loaded in the browser. Similarities,
   neighbours and maps are computed when the page opens; nothing below is
   typed in by hand except which words to look at. */

const GROUPS = [
    { id: 'animals', name: 'Animals', color: '#38bdf8', words: ['cat', 'dog', 'horse', 'cow', 'sheep', 'lion', 'tiger', 'mouse'] },
    { id: 'countries', name: 'Countries', color: '#fb923c', words: ['france', 'germany', 'italy', 'spain', 'japan', 'china', 'india', 'brazil'] },
    { id: 'food', name: 'Food', color: '#a3e635', words: ['bread', 'cheese', 'rice', 'soup', 'butter', 'meat', 'cake', 'sugar'] },
    { id: 'colours', name: 'Colours', color: '#e879f9', words: ['red', 'blue', 'green', 'yellow', 'purple', 'orange', 'pink', 'brown'] },
    { id: 'jobs', name: 'Jobs', color: '#facc15', words: ['doctor', 'nurse', 'teacher', 'lawyer', 'engineer', 'farmer', 'pilot', 'chef'] },
    { id: 'verbs', name: 'Verbs', color: '#f87171', words: ['run', 'walk', 'jump', 'swim', 'climb', 'throw', 'sing', 'dance'] },
];
const TOUR_GROUPS = ['animals', 'countries', 'food', 'colours', 'jobs'];
const COSINE_PAIRS = [['cat', 'dog'], ['cat', 'kitten'], ['cat', 'car'], ['cat', 'democracy']];
const SURPRISE_PAIRS = [['up', 'down'], ['money', 'bank'], ['river', 'bank'], ['guitar', 'mountain']];
const NEIGHBOUR_WORDS = ['cat', 'paris', 'apple'];
const NEIGHBOUR_NOTES = {
    cat: 'Pets and animals — and "cats", which is a different word with a vector of its own.',
    paris: 'Other European capitals, and "france": a capital and its country turn up in the same sentences.',
    apple: 'Computer companies, not fruit. In the Wikipedia and news text GloVe learned from, Apple the company is written about far more than the fruit, and one spelling gets one vector.',
};
const SURPRISE_NOTES = {
    'up|down': 'Opposites sit close together. "Up" and "down" fill the same slots in sentences (prices went ___, turn it ___), and context is all GloVe learned from.',
    'money|bank': '"Bank" is close to "money": the financial sense dominates the text GloVe was trained on.',
    'river|bank': 'The riverside sense of "bank" barely registers. There is one vector per spelling, so every sense is averaged into it, weighted by how often each is used.',
    'guitar|mountain': 'Unrelated words do not land at 0. Every GloVe vector shares a common direction, so even unrelated pairs come out mildly positive.',
};
/* Cosine buckets for the predict prompt; edges at 0.25, 0.5 and 0.75. */
const BUCKETS = [[-1, 0.25, 'below 0.25'], [0.25, 0.5, '0.25 to 0.50'], [0.5, 0.75, '0.50 to 0.75'], [0.75, 1.01, 'above 0.75']];
const EDGE_MARGIN = 0.02;
const RANDOM_SEED = 4242;

const ACTS = [
    { id: 1, label: 'Numbers', icon: Grid3x3 },
    { id: 2, label: 'Cosine', icon: Ruler },
    { id: 3, label: 'Neighbours', icon: Users },
    { id: 4, label: 'Surprises', icon: Sparkles },
    { id: 5, label: 'Map', icon: MapIcon },
    { id: 6, label: 'Recap', icon: ListChecks },
];

const f2 = (x) => x.toFixed(2);
const f3 = (x) => x.toFixed(3);
const degrees = (c) => (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI;
const bucketOf = (c) => BUCKETS.findIndex(([lo, hi]) => c >= lo && c < hi);
const nearEdge = (c) => BUCKETS.some(([lo]) => lo > -1 && Math.abs(c - lo) < EDGE_MARGIN);

/** The dot product, both lengths, the cosine and the 100 products of a pair. */
function pairStats(va, vb) {
    let dot = 0, na = 0, nb = 0;
    const products = new Array(va.length);
    for (let j = 0; j < va.length; j++) {
        products[j] = va[j] * vb[j];
        dot += products[j];
        na += va[j] * va[j];
        nb += vb[j] * vb[j];
    }
    na = Math.sqrt(na); nb = Math.sqrt(nb);
    return { dot, na, nb, cos: na && nb ? dot / (na * nb) : 0, products };
}

/** Vectors for every word, optionally cut to the first `dims` numbers or
    replaced by seeded random ones (the page's two "break it" switches). */
function makeSpace(wv, dims = 100, random = false) {
    const n = wv.words.length;
    const data = new Float64Array(n * dims);
    if (random) {
        const rng = createRng(RANDOM_SEED);
        for (let i = 0; i < n * dims; i++) data[i] = rng.normal();
    } else {
        for (let i = 0; i < n; i++) {
            const v = wv.vector(wv.words[i]);
            for (let j = 0; j < dims; j++) data[i * dims + j] = v[j];
        }
    }
    const unit = new Float64Array(n * dims);
    for (let i = 0; i < n; i++) {
        let s = 0;
        for (let j = 0; j < dims; j++) s += data[i * dims + j] ** 2;
        const inv = s ? 1 / Math.sqrt(s) : 0;
        for (let j = 0; j < dims; j++) unit[i * dims + j] = data[i * dims + j] * inv;
    }
    const at = (arr, w) => (wv.index.has(w) ? arr.subarray(wv.index.get(w) * dims, (wv.index.get(w) + 1) * dims) : null);
    return {
        dims, random, words: wv.words,
        has: (w) => wv.index.has(w),
        raw: (w) => at(data, w),
        unit: (w) => at(unit, w),
        /** The k words with the highest cosine to w, w itself excluded. */
        nearest(w, k = 8) {
            const q = at(unit, w);
            if (!q) return [];
            const self = wv.index.get(w);
            const top = [];
            for (let i = 0; i < n; i++) {
                if (i === self) continue;
                let s = 0;
                for (let j = 0; j < dims; j++) s += unit[i * dims + j] * q[j];
                if (top.length < k || s > top[top.length - 1].sim) {
                    top.push({ word: wv.words[i], sim: s });
                    top.sort((a, b) => b.sim - a.sim);
                    if (top.length > k) top.pop();
                }
            }
            return top;
        },
    };
}

/** A PCA map of some words: 3 coordinates each, the variance kept, and each
    word's nearest neighbour in full dimensions, on the 2D map and in 3D. */
function mapOf(unitOf, words) {
    const rows = words.map(w => Array.from(unitOf(w)));
    const p = pca(rows, 3);
    const coords = p.projected;
    const closest = (i, score) => {
        let best = -1, bestScore = -Infinity;
        for (let j = 0; j < rows.length; j++) {
            if (j === i) continue;
            const s = score(i, j);
            if (s > bestScore) { bestScore = s; best = j; }
        }
        return best;
    };
    const cosine = (i, j) => rows[i].reduce((s, x, k) => s + x * rows[j][k], 0);
    const near = (d) => (i, j) => -coords[i].slice(0, d).reduce((s, x, k) => s + (x - coords[j][k]) ** 2, 0);
    const trueNN = rows.map((_, i) => closest(i, cosine));
    const nn2 = rows.map((_, i) => closest(i, near(2)));
    const nn3 = rows.map((_, i) => closest(i, near(3)));
    return {
        coords, explained: p.explained, trueNN, nn2, nn3, cosine,
        agree2: trueNN.filter((t, i) => nn2[i] === t).length,
        agree3: trueNN.filter((t, i) => nn3[i] === t).length,
    };
}

const groupOf = (w) => GROUPS.find(g => g.words.includes(w));

function generateSteps(wv) {
    const steps = [];
    const s = (act, actName, data, explanation) => steps.push({ act, actName, ...data, explanation });
    const vec = (w) => Array.from(wv.vector(w));
    const stats = (a, b) => ({ a, b, ...pairStats(wv.vector(a), wv.vector(b)) });

    // Act 1 — a word is a list of numbers.
    const cat = vec('cat');
    s(1, 'One word, 100 numbers', { kind: 'vectors', words: ['cat'], vecs: [cat] },
        `GloVe stores "cat" as 100 numbers, drawn here as a 10 × 10 grid read row by row: blue is positive, orange negative, from ${f2(Math.min(...cat))} to ${f2(Math.max(...cat))}. No single number means "animal" or "furry". Whatever the vector knows is spread across all 100.`);
    const dog = vec('dog'), car = vec('car');
    const agree = (u, v) => u.filter((x, j) => Math.sign(x) === Math.sign(v[j])).length;
    s(1, 'Similar words, similar patterns', { kind: 'vectors', words: ['cat', 'dog', 'car'], vecs: [cat, dog, car] },
        `Put "dog" and "car" beside it. "cat" and "dog" have the same sign in ${agree(cat, dog)} of their 100 numbers; "cat" and "car" in ${agree(cat, car)}. The vectors were learned from which words appear near which, and cats and dogs keep the same company.`);

    // Act 2 — cosine similarity, one pair at a time.
    const cosineSteps = (act, actName, pairs, notes) => {
        for (const [a, b] of pairs) {
            const st = stats(a, b);
            s(act, actName, { kind: 'cosine', reveal: false, ...st },
                `Multiply "${a}" and "${b}" number by number and add the 100 products: ${a} · ${b} = ${f2(st.dot)}. The lengths are ‖${a}‖ = ${f2(st.na)} and ‖${b}‖ = ${f2(st.nb)}. Dividing by both leaves only the angle between them.`);
            const verdict = notes?.[`${a}|${b}`] ?? [
                'Barely related: the two words rarely share a context.',
                'Loosely related: some shared contexts, many different ones.',
                'Clearly related, though not interchangeable.',
                'Very close: these words turn up in nearly the same sentences.',
            ][bucketOf(st.cos)];
            s(act, actName, { kind: 'cosine', reveal: true, ...st },
                `cos θ = ${f2(st.dot)} ÷ (${f2(st.na)} × ${f2(st.nb)}) = ${f3(st.cos)}, an angle of ${degrees(st.cos).toFixed(1)}°. ${verdict}`);
        }
    };
    cosineSteps(2, 'Cosine similarity', COSINE_PAIRS);

    // Act 3 — nearest neighbours over the whole vocabulary.
    const space = makeSpace(wv);
    for (const w of NEIGHBOUR_WORDS) {
        const list = space.nearest(w, 8);
        s(3, 'Nearest neighbours', { kind: 'neighbours', word: w, list },
            `The 8 words with the highest cosine to "${w}", out of ${(wv.words.length - 1).toLocaleString('en-US')}: ${list.slice(0, 4).map(x => `${x.word} (${f2(x.sim)})`).join(', ')}… ${NEIGHBOUR_NOTES[w]}`);
    }

    // Act 4 — what similarity does not mean.
    const rng = createRng(11);
    const randomPairs = Array.from({ length: 2000 }, () => pairStats(wv.vector(rng.pick(wv.words)), wv.vector(rng.pick(wv.words))).cos).sort((x, y) => x - y);
    const typical = randomPairs[1000];
    cosineSteps(4, 'What similarity is not', SURPRISE_PAIRS, {
        ...SURPRISE_NOTES,
        'guitar|mountain': `${SURPRISE_NOTES['guitar|mountain']} The median over 2,000 random word pairs is ${f2(typical)}.`,
    });

    // Act 5 — a 2D map, and what it loses.
    const words = GROUPS.filter(g => TOUR_GROUPS.includes(g.id)).flatMap(g => g.words);
    const m = mapOf(wv.unitVector, words);
    const points = words.map((w, i) => ({ x: m.coords[i][0], y: m.coords[i][1], label: w, color: groupOf(w).color, pinned: true }));
    const sameGroup2 = words.filter((w, i) => groupOf(words[m.nn2[i]]) === groupOf(w)).length;
    const pct = (x) => (100 * x).toFixed(1);
    s(5, 'A map of meaning', { kind: 'map', points, selected: null, neighbors: null, legend: TOUR_GROUPS },
        `Principal component analysis finds the two directions along which these ${words.length} vectors vary most and flattens everything onto them. The groups separate: ${sameGroup2} of the ${words.length} words have their closest dot on the map in their own group.`);
    const kept2 = m.explained[0] + m.explained[1], kept3 = kept2 + m.explained[2];
    s(5, 'A map of meaning', { kind: 'map', points, selected: null, neighbors: null, legend: TOUR_GROUPS, kept2, kept3 },
        `But those two directions keep only ${pct(kept2)}% of the variation among these words; a third would add ${pct(m.explained[2])} points more. Everything else in the 100 dimensions is folded flat, so the map is a shadow, not the space.`);
    const misfit = words.findIndex((w, i) => m.nn2[i] !== m.trueNN[i] && groupOf(words[m.nn2[i]]) !== groupOf(w));
    const mi = misfit >= 0 ? misfit : words.findIndex((_, i) => m.nn2[i] !== m.trueNN[i]);
    const t = m.trueNN[mi], fake = m.nn2[mi];
    s(5, 'A map of meaning', { kind: 'map', points, selected: mi, neighbors: [t, fake], legend: TOUR_GROUPS, kept2, kept3, misfit: { word: words[mi], fake: words[fake], real: words[t], cos: m.cosine(mi, t), fakeCos: m.cosine(mi, fake) } },
        `On the map, "${words[mi]}" sits closest to "${words[fake]}" (cos ${f2(m.cosine(mi, fake))}); in all 100 dimensions its nearest word here is "${words[t]}" (cos ${f2(m.cosine(mi, t))}). Only ${m.agree2} of ${words.length} words keep their true nearest neighbour on the flat map, and ${m.agree3} in 3D. Measure similarity in the full space, never on the picture.`);

    // Act 6 — recap.
    const ud = stats('up', 'down');
    s(6, 'Recap', { kind: 'recap', facts: [
        ['A word is a vector', `100 numbers per word, learned from which words appear near which.`],
        ['Similarity is an angle', `cos θ = a · b / (‖a‖ ‖b‖): ${f3(stats('cat', 'dog').cos)} for cat and dog, ${f3(stats('cat', 'democracy').cos)} for cat and democracy.`],
        ['Close is not synonymous', `Opposites share contexts: up and down score ${f3(ud.cos)}. One spelling, one vector, so "bank" blends its senses.`],
        ['Maps are shadows', `Two principal components keep ${pct(kept2)}% of the variation; only ${m.agree2} of ${words.length} words keep their nearest neighbour.`],
    ] }, 'A language model starts from exactly this: a table with one learned vector per token. Embedding Arithmetic shows that directions in this space, not just distances, carry meaning.');
    return steps;
}

function predictFor(step, next) {
    if (!next || step.kind !== 'cosine' || step.reveal || next.kind !== 'cosine' || !next.reveal) return null;
    if (nearEdge(next.cos)) return null;
    return {
        question: `Where does cos(${step.a}, ${step.b}) land?`,
        options: BUCKETS.map(b => b[2]),
        correct: bucketOf(next.cos),
        because: `${f2(step.dot)} ÷ (${f2(step.na)} × ${f2(step.nb)}) = ${f3(next.cos)}.`,
    };
}

function formulaFor(step) {
    if (step.kind === 'vectors') return String.raw`\text{${step.words[0]}} \;\mapsto\; \mathbf{v} \in \mathbb{R}^{100}`;
    if (step.kind === 'cosine') {
        const head = String.raw`\cos\theta = \frac{a \cdot b}{\lVert a \rVert\,\lVert b \rVert} = \frac{${f2(step.dot)}}{${f2(step.na)} \times ${f2(step.nb)}}`;
        return step.reveal ? String.raw`${head} = ${f3(step.cos)}, \quad \theta = ${degrees(step.cos).toFixed(1)}^\circ` : head;
    }
    if (step.kind === 'neighbours') return String.raw`\text{nearest}(\text{${step.word}}) = \operatorname{arg\,max}_{u \ne w}\; \cos(w, u)`;
    if (step.kind === 'map') {
        return step.kept2 != null
            ? String.raw`\text{PC}_1 + \text{PC}_2 \text{ keep } ${(100 * step.kept2).toFixed(1)}\% \text{ of the variance}`
            : String.raw`(x, y) = \big((\mathbf{v} - \bar{\mathbf{v}}) \cdot \text{PC}_1,\; (\mathbf{v} - \bar{\mathbf{v}}) \cdot \text{PC}_2\big)`;
    }
    return String.raw`\cos\theta = \frac{a \cdot b}{\lVert a \rVert\,\lVert b \rVert}`;
}

const quizQuestions = [
    {
        question: 'What does the cosine similarity of two word vectors measure?',
        options: [
            'How many letters the two words share',
            'The angle between the vectors, ignoring their lengths',
            'How often the two words appear in the same sentence',
            'The difference between the vectors’ lengths',
        ],
        correct: 1,
        explanation: 'cos θ = a · b / (‖a‖ ‖b‖). Dividing the dot product by both lengths leaves only the direction: 1 for the same direction, 0 for a right angle.',
    },
    {
        question: 'In GloVe, “buy” and “sell” have a cosine of 0.94 — higher than “big” and “large” (0.71). Why?',
        options: [
            'GloVe treats all short verbs as if they were the same word',
            'Buy and sell describe the same event, so they mean the same thing',
            'Shorter words always get similar vectors',
            'Opposites appear in the same contexts, and context is all it learns',
        ],
        correct: 3,
        explanation: 'Embeddings capture which words appear near which. “Buy” and “sell” share almost all their contexts (shares, stocks, price), so their vectors point the same way even though they mean opposite things.',
    },
    {
        question: 'A 2D map of word vectors puts two words right next to each other. What can you conclude?',
        options: [
            'Very little: the map keeps only part of the variation',
            'They are each other’s nearest neighbours in the full space',
            'They are synonyms',
            'Their cosine similarity is exactly 1',
        ],
        correct: 0,
        explanation: 'Projecting 100 dimensions onto 2 keeps only the variation along two directions. Measured on this page’s 40 words, most of them have a different nearest neighbour on the map than in the full space.',
    },
];

const codeExample = `import gzip
import numpy as np

# GloVe 6B, 100 dimensions (the file the page's vectors were cut from)
words, rows = [], []
with gzip.open("glove-wiki-gigaword-100.gz", "rt", encoding="utf-8") as f:
    next(f)                                   # header: "400000 100"
    for line in f:
        w, *xs = line.rstrip().split(" ")
        words.append(w); rows.append(np.array(xs, dtype=np.float32))
E = np.stack(rows)                            # [400000, 100]
index = {w: i for i, w in enumerate(words)}

def cos(a, b):
    a, b = E[index[a]], E[index[b]]
    return a @ b / (np.linalg.norm(a) * np.linalg.norm(b))

print(E.shape)                                # (400000, 100)
print(round(float(cos("cat", "dog")), 2))     # 0.88
print(round(float(cos("cat", "car")), 2))     # 0.31
print(round(float(cos("buy", "sell")), 2))    # 0.94 -- opposites, yet very close

unit = E / np.linalg.norm(E, axis=1, keepdims=True)
sims = unit @ unit[index["cat"]]              # cosine with every word at once
print([words[i] for i in np.argsort(-sims)[1:6]])
# ['dog', 'rabbit', 'cats', 'monkey', 'pet']`;

/* ── scenes ─────────────────────────────────────────────── */

const px = (v) => Math.round(v * 100) / 100;

function VectorGrid({ word, vec, domain }) {
    const grid = Array.from({ length: 10 }, (_, r) => vec.slice(r * 10, r * 10 + 10));
    return (
        <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-1.5">
                <span className="font-mono text-sm text-slate-100">{word}</span>
                <ShapeTag names={['d']} shape={[vec.length]} />
            </div>
            <div className="max-w-[180px]">
                <Heatmap data={grid} scale="diverging" domain={domain} cellSize={18} showValues={false} ariaLabel={`The 100 numbers of ${word}`} />
            </div>
        </div>
    );
}

function ProductBars({ products, label }) {
    const n = products.length;
    const m = Math.max(1e-9, ...products.map(Math.abs));
    const W = 500, H = 130, mid = 65, bw = W / n;
    const sum = products.reduce((a, b) => a + b, 0);
    const pos = products.filter(x => x > 0).reduce((a, b) => a + b, 0);
    return (
        <div>
            <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={label} className="block">
                <line x1="0" x2={W} y1={mid} y2={mid} stroke="#334155" />
                {products.map((p, j) => {
                    const h = px((Math.abs(p) / m) * (mid - 6));
                    return <rect key={j} x={px(j * bw + 0.5)} y={p >= 0 ? px(mid - h) : mid} width={px(bw - 1)} height={h} fill={p >= 0 ? '#38bdf8' : '#fb923c'} />;
                })}
            </svg>
            <div className="flex flex-wrap justify-between gap-2 text-[11px] text-slate-400 font-mono tabular-nums mt-1">
                <span>aᵢ × bᵢ for i = 1 … {n}</span>
                <span>positive {f2(pos)} · negative {f2(sum - pos)} · sum {f2(sum)}</span>
            </div>
        </div>
    );
}

function AngleDial({ cos }) {
    const th = Math.acos(Math.max(-1, Math.min(1, cos)));
    const b = [Math.cos(th), Math.sin(th)];
    return (
        <div className="max-w-[260px] mx-auto">
            <Plane2D xRange={[-1.2, 1.2]} yRange={[-0.35, 1.2]} grid={0} axes={false} width={260} ariaLabel={`Two unit vectors at ${degrees(cos).toFixed(1)} degrees`}>
                <Vector to={[1, 0]} color="#38bdf8" width={3} />
                <Vector to={b} color="#f472b6" width={3} />
                <Label at={[0.18, -0.2]} color="#cbd5e1" size={12}>{`θ = ${degrees(cos).toFixed(1)}°`}</Label>
            </Plane2D>
        </div>
    );
}

function BucketScale({ cos, reveal }) {
    const W = 500, x = (c) => px(((c + 0.25) / 1.25) * W);
    return (
        <svg viewBox={`0 0 ${W} 44`} width="100%" role="img" aria-label="Where the cosine falls" className="block">
            {BUCKETS.map(([lo, hi], k) => (
                <rect key={k} x={x(Math.max(lo, -0.25))} y="10" width={px(x(Math.min(hi, 1)) - x(Math.max(lo, -0.25)))} height="12"
                    fill={['#1e293b', '#273449', '#164e63', '#155e75'][k]} stroke="#020617" />
            ))}
            {[0, 0.25, 0.5, 0.75, 1].map(v => (
                <text key={v} x={x(v)} y="38" fontSize="11" fill="#94a3b8" textAnchor="middle">{v}</text>
            ))}
            {reveal && <path d={`M ${px(x(cos) - 6)} 1 L ${px(x(cos) + 6)} 1 L ${x(cos)} 9 Z`} fill="#facc15" />}
            {reveal && <line x1={x(cos)} x2={x(cos)} y1="8" y2="24" stroke="#facc15" strokeWidth="2" />}
        </svg>
    );
}

function CosineScene({ step }) {
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="px-2.5 py-1 rounded-md bg-sky-500/15 border border-sky-500/40 font-mono text-sky-100">{step.a}</span>
                <span className="text-slate-500">and</span>
                <span className="px-2.5 py-1 rounded-md bg-pink-500/15 border border-pink-500/40 font-mono text-pink-100">{step.b}</span>
                <ShapeTag names={['d']} shape={[step.products.length]} className="ml-auto" />
            </div>
            <ProductBars products={step.products} label={`The 100 products of ${step.a} and ${step.b}`} />
            <div className="grid grid-cols-3 gap-2 text-center">
                {[[`${step.a} · ${step.b}`, f2(step.dot)], [`‖${step.a}‖`, f2(step.na)], [`‖${step.b}‖`, f2(step.nb)]].map(([k, v]) => (
                    <div key={k} className="rounded-lg bg-slate-800/70 border border-slate-700/60 py-1.5 min-w-0">
                        <div className="text-[11px] text-slate-500 truncate px-1">{k}</div>
                        <div className="font-mono text-sm text-slate-100 tabular-nums">{v}</div>
                    </div>
                ))}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] items-center gap-4">
                <div>
                    <div className="text-xs text-slate-400 mb-1">cosine {step.reveal ? <span className="font-mono text-amber-300">{f3(step.cos)}</span> : <span className="text-slate-500">?</span>}</div>
                    <BucketScale cos={step.cos} reveal={step.reveal} />
                </div>
                {step.reveal && <AngleDial cos={step.cos} />}
            </div>
        </div>
    );
}

function NeighbourList({ word, list, onPick }) {
    return (
        <div className="space-y-1.5">
            {list.map(x => (
                <div key={x.word} className="grid grid-cols-[6.5rem_1fr_3rem] items-center gap-2 text-xs">
                    {onPick ? (
                        <button onClick={() => onPick(x.word)} className="text-left font-mono text-slate-200 hover:text-cyan-300 truncate">{x.word}</button>
                    ) : <span className="font-mono text-slate-200 truncate">{x.word}</span>}
                    <span className="h-3 rounded bg-slate-800 overflow-hidden"><span className="block h-full rounded bg-cyan-500" style={{ width: `${Math.max(0, x.sim) * 100}%` }} /></span>
                    <span className="font-mono tabular-nums text-slate-300 text-right">{f2(x.sim)}</span>
                </div>
            ))}
            {list.length === 0 && <p className="text-xs text-slate-500">No neighbours for “{word}”.</p>}
        </div>
    );
}

function Legend({ ids }) {
    return (
        <div className="flex flex-wrap gap-3 text-xs text-slate-400">
            {GROUPS.filter(g => ids.includes(g.id)).map(g => (
                <span key={g.id} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: g.color }} />{g.name}</span>
            ))}
        </div>
    );
}

function VisualizationPanel({ step }) {
    if (step.kind === 'vectors') {
        const m = Math.max(...step.vecs.flat().map(Math.abs));
        return (
            <div className="space-y-3">
                <div className="flex flex-wrap gap-6">
                    {step.words.map((w, k) => <VectorGrid key={w} word={w} vec={step.vecs[k]} domain={[-m, m]} />)}
                </div>
                <p className="text-[11px] text-slate-500">numbers 1–100, read left to right, top to bottom · blue positive, orange negative</p>
            </div>
        );
    }
    if (step.kind === 'cosine') return <CosineScene step={step} />;
    if (step.kind === 'neighbours') {
        return (
            <div className="space-y-3">
                <div className="text-sm text-slate-300">nearest to <span className="font-mono text-cyan-200">{step.word}</span></div>
                <NeighbourList word={step.word} list={step.list} />
            </div>
        );
    }
    if (step.kind === 'map') {
        return (
            <div className="space-y-2">
                <EmbeddingMap points={step.points} selected={step.selected} neighbors={step.neighbors} labelAll ariaLabel="Forty words projected onto their first two principal components" />
                <Legend ids={step.legend} />
                {step.misfit && (
                    <p className="text-xs text-slate-400">
                        <span className="font-mono text-amber-300">{step.misfit.word}</span>: on the map nearest <span className="font-mono">{step.misfit.fake}</span> (cos {f2(step.misfit.fakeCos)}) · truly nearest <span className="font-mono">{step.misfit.real}</span> (cos {f2(step.misfit.cos)})
                    </p>
                )}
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

function WordInput({ value, onChange, label, has }) {
    const w = value.trim().toLowerCase();
    return (
        <label className="block min-w-0">
            <span className="block text-xs text-slate-400 mb-1">{label}</span>
            <input value={value} onChange={e => onChange(e.target.value.slice(0, 30))} spellCheck={false}
                className={`w-full bg-slate-900 border rounded-lg px-3 py-1.5 text-sm font-mono text-slate-100 focus:outline-none ${w && !has(w) ? 'border-rose-500/70' : 'border-slate-700 focus:border-cyan-500'}`} />
            {w && !has(w) && <span className="block text-[11px] text-rose-300 mt-1">not among the 8,674 words loaded</span>}
        </label>
    );
}

function Map3D({ words, coords }) {
    const m = Math.max(1e-9, ...coords.flatMap(c => c.slice(0, 3).map(Math.abs)));
    const k = 3 / m;
    return (
        <Scene3D height={400} distance={10} axisSize={3.4} ariaLabel="The words on their first three principal components"
            fallback={<p className="text-sm text-slate-300">The 2D map shows the first two of these three directions.</p>}>
            {(P) => (
                <>
                    {words.map((w, i) => (
                        <P.Point3D key={w} at={[coords[i][0] * k, coords[i][1] * k, (coords[i][2] ?? 0) * k]} color={groupOf(w)?.color ?? '#cbd5e1'} size={0.07} label={w} />
                    ))}
                </>
            )}
        </Scene3D>
    );
}

function Explore({ wv }) {
    const [word, setWord] = useState('cat');
    const [pairA, setPairA] = useState('buy');
    const [pairB, setPairB] = useState('sell');
    const [dims, setDims] = useState(100);
    const [random, setRandom] = useState(false);
    const [groups, setGroups] = useState(TOUR_GROUPS);
    const [extra, setExtra] = useState('');
    const [view, setView] = useState('2d');
    const [sel, setSel] = useState(null);

    const space = useMemo(() => makeSpace(wv, dims, random), [wv, dims, random]);
    const full = useMemo(() => makeSpace(wv), [wv]);
    const w = word.trim().toLowerCase();
    const list = useMemo(() => (space.has(w) ? space.nearest(w, 10) : []), [space, w]);
    const fullList = useMemo(() => (full.has(w) ? full.nearest(w, 10) : []), [full, w]);
    const overlap = list.filter(x => fullList.some(y => y.word === x.word)).length;
    const a = pairA.trim().toLowerCase(), b = pairB.trim().toLowerCase();
    const pair = space.has(a) && space.has(b) && a !== b ? pairStats(space.raw(a), space.raw(b)) : null;

    const mapWords = useMemo(() => {
        const extras = extra.toLowerCase().split(/[\s,]+/).filter(x => x && wv.has(x));
        return [...new Set([...GROUPS.filter(g => groups.includes(g.id)).flatMap(g => g.words), ...extras])];
    }, [groups, extra, wv]);
    const map = useMemo(() => (mapWords.length >= 4 ? mapOf(space.unit, mapWords) : null), [space, mapWords]);
    const selIndex = sel != null && sel < mapWords.length ? sel : null;
    const points = map ? mapWords.map((x, i) => ({ x: map.coords[i][0], y: map.coords[i][1], label: x, color: groupOf(x)?.color ?? '#cbd5e1', pinned: mapWords.length <= 48 })) : [];
    const toggle = (id) => { setSel(null); setGroups(gs => (gs.includes(id) ? gs.filter(x => x !== id) : [...gs, id])); };
    const domainOf = (v) => { const m = Math.max(1e-9, ...v.filter(Number.isFinite).map(Math.abs)); return [-m, m]; };
    // The grid shows the vector in use: dropped numbers are hatched, random ones replace the real ones.
    const shown = space.has(w) ? Array.from({ length: 100 }, (_, j) => (j < dims ? space.raw(w)[j] : NaN)) : null;

    const notes = [];
    if (random) notes.push(`Random vectors: every word now gets 100 numbers drawn at random. "${w}"'s nearest words share nothing with it, and their cosines are only ${list.length ? f2(list[0].sim) : '—'} at best — two random 100-number vectors are almost at right angles. The meaning was in what training learned, not in having 100 numbers.`);
    else if (dims < 100) notes.push(`Only the first ${dims} of the 100 numbers: ${overlap} of "${w}"'s 10 true nearest neighbours ${overlap === 1 ? 'survives' : 'survive'}. No handful of numbers holds the meaning; it is spread across all of them.`);

    return (
        <div className="space-y-4">
            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-white">Look up a word</h3>
                    <SourceChip kind={random ? 'illustrative' : 'real'}>{random ? 'Random vectors — the break is on' : `GloVe · ${dims} of 100 numbers`}</SourceChip>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                    <div className="w-40"><WordInput value={word} onChange={setWord} label="Word" has={wv.has} /></div>
                    {['cat', 'paris', 'apple', 'king', 'python', 'bank', 'happy'].map(x => (
                        <button key={x} onClick={() => setWord(x)} className="text-xs px-2.5 py-1 rounded-lg border border-slate-700 text-slate-300 hover:border-cyan-500 font-mono">{x}</button>
                    ))}
                </div>
                {space.has(w) && (
                    <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-5 items-start">
                        <VectorGrid word={w} vec={shown} domain={domainOf(shown)} />
                        <div className="min-w-0">
                            <div className="text-xs text-slate-400 mb-2">10 nearest by cosine{dims < 100 && !random ? `, using ${dims} numbers` : ''} — click one to look it up</div>
                            <NeighbourList word={w} list={list} onPick={setWord} />
                        </div>
                    </div>
                )}
            </div>

            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-4">
                <h3 className="text-sm font-semibold text-white">Compare two words</h3>
                <div className="grid grid-cols-2 gap-3 max-w-md">
                    <WordInput value={pairA} onChange={setPairA} label="a" has={wv.has} />
                    <WordInput value={pairB} onChange={setPairB} label="b" has={wv.has} />
                </div>
                <div className="flex flex-wrap gap-1.5">
                    {[['buy', 'sell'], ['cat', 'dog'], ['river', 'bank'], ['coffee', 'tea'], ['king', 'democracy']].map(([x, y]) => (
                        <button key={x + y} onClick={() => { setPairA(x); setPairB(y); }} className="text-xs px-2.5 py-1 rounded-lg border border-slate-700 text-slate-300 hover:border-cyan-500 font-mono">{x} / {y}</button>
                    ))}
                </div>
                {pair && (
                    <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-4 items-center">
                        <div className="min-w-0 space-y-3">
                            <ProductBars products={pair.products} label={`The products of ${a} and ${b}`} />
                            <div className="text-slate-100 text-sm overflow-x-auto">
                                <Tex block>{String.raw`\cos\theta = \frac{${f2(pair.dot)}}{${f2(pair.na)} \times ${f2(pair.nb)}} = ${f3(pair.cos)}`}</Tex>
                            </div>
                        </div>
                        <AngleDial cos={pair.cos} />
                    </div>
                )}
            </div>

            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-white">Map the words</h3>
                    <div className="inline-flex rounded-lg border border-slate-700 p-0.5 bg-slate-900">
                        {[['2d', '2D', Square], ['3d', '3D', Box]].map(([k, label, Icon]) => (
                            <button key={k} onClick={() => setView(k)} aria-pressed={view === k}
                                className={`flex items-center gap-1 text-xs px-2.5 py-1 rounded-md ${view === k ? 'bg-cyan-600 text-white' : 'text-slate-400 hover:text-slate-200'}`}><Icon className="h-3.5 w-3.5" />{label}</button>
                        ))}
                    </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                    {GROUPS.map(g => (
                        <button key={g.id} onClick={() => toggle(g.id)} aria-pressed={groups.includes(g.id)}
                            className={`flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-lg border ${groups.includes(g.id) ? 'border-slate-500 text-slate-100 bg-slate-800' : 'border-slate-800 text-slate-500'}`}>
                            <span className="h-2 w-2 rounded-full" style={{ background: g.color }} />{g.name}
                        </button>
                    ))}
                </div>
                <input value={extra} onChange={e => { setSel(null); setExtra(e.target.value.slice(0, 120)); }} placeholder="add your own words, separated by commas"
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-sm font-mono text-slate-100 focus:outline-none focus:border-cyan-500" />
                {!map ? <p className="text-sm text-slate-500">Pick at least four words.</p> : view === '2d' ? (
                    <>
                        <EmbeddingMap points={points} selected={selIndex} onSelect={setSel} neighbors={selIndex != null ? [map.trueNN[selIndex]] : null}
                            ariaLabel="The chosen words on their first two principal components" />
                        <p className="text-xs text-slate-400">
                            {selIndex != null
                                ? <>“{mapWords[selIndex]}”: truly nearest <span className="font-mono text-slate-200">{mapWords[map.trueNN[selIndex]]}</span> (cos {f2(map.cosine(selIndex, map.trueNN[selIndex]))}); nearest dot on the map <span className="font-mono text-slate-200">{mapWords[map.nn2[selIndex]]}</span>.</>
                                : 'Click a dot to see its true nearest neighbour among these words.'}
                        </p>
                    </>
                ) : <Map3D words={mapWords} coords={map.coords} />}
                {map && (
                    <p className="text-xs text-slate-500">
                        {mapWords.length} words · 2 components keep {(100 * (map.explained[0] + map.explained[1])).toFixed(1)}% of their variation, 3 keep {(100 * (map.explained[0] + map.explained[1] + map.explained[2])).toFixed(1)}% · true nearest neighbour kept by {map.agree2} words in 2D, {map.agree3} in 3D
                    </p>
                )}
            </div>

            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-3">
                <ParamSlider label="Numbers kept per word" value={dims} onChange={(v) => { setDims(v); setRandom(false); }} min={2} max={100} step={1} accent="cyan"
                    hint={dims === 100 ? 'All 100 — the real vectors' : `The first ${dims} of 100`} />
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-slate-400 mr-1">Break it:</span>
                    <button onClick={() => { setRandom(false); setDims(5); }} className="text-xs px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:border-cyan-500">Keep 5 of the 100 numbers</button>
                    <button onClick={() => { setDims(100); setRandom(true); }} className="text-xs px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:border-cyan-500">Random vectors</button>
                    <button onClick={() => { setDims(100); setRandom(false); }}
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

export default function WordEmbeddingsPage() {
    const { data: wv, error, retry } = useLoaded(loadWordVectors);
    const [mode, setMode] = useState('guided');
    const [quizState, setQuizState] = useState({ current: 0, selected: null, answered: false, score: 0, complete: false });
    const stepHistory = useMemo(() => (wv ? generateSteps(wv) : []), [wv]);
    const play = useStepPlayback(stepHistory, 1700);
    const predict = usePredict(stepHistory, play.current, predictFor, play.pause);
    const step = play.step;

    return (
        <div className="min-h-screen bg-slate-950">
            <PageHeader section="Language Models" sectionHref="/language-models" title="Word Embeddings"
                buildsOn={[['Dot Product', '/vectors/dot-product'], ['Norms and Unit Vectors', '/vectors/norms-and-unit-vectors']]}>
                A model cannot do arithmetic on the word &ldquo;cat&rdquo;, so it looks up 100 numbers instead. Explore real GloVe vectors: the angle between two of them measures how alike their contexts are.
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
                            <GuidedPlayer acts={ACTS} steps={stepHistory} play={play} predict={predict} accent="cyan">
                                <VisualizationPanel step={step} />
                            </GuidedPlayer>
                            {predict.prompt && <PredictPrompt predict={predict} accent="cyan" />}
                            <ExplanationBox text={step.explanation} predict={predict} accent="cyan" />
                            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-6 text-slate-100 text-sm sm:text-base overflow-x-auto">
                                <Tex block>{formulaFor(step)}</Tex>
                            </div>
                        </>
                    )}

                    <InCode title="Cosine similarity and nearest neighbours in NumPy" code={codeExample} />
                </div>

                <aside className="space-y-4">
                    <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-5">
                        <h2 className="text-sm font-semibold text-white mb-3">Where the numbers come from</h2>
                        <p className="text-sm text-slate-400 leading-relaxed">
                            GloVe was trained on 6 billion words of Wikipedia and news text. It sets each word&apos;s 100 numbers so that the dot product of two words&apos; vectors predicts how often they appear near each other. Nobody chooses what any single number means.
                        </p>
                        <p className="text-xs text-slate-500 mt-3">This page loads 8,674 of its 400,000 words — the 8,000 most frequent plus the ones these pages use — stored to 8 bits per number. Similarities match the full-precision file to within 0.01.</p>
                    </div>

                    <Misconception claim="Words with nearby vectors mean the same thing.">
                        <p>Nearby vectors share contexts, not meanings. Over 30 pairs of opposites (hot/cold, buy/sell, up/down, male/female…) the mean cosine is 0.77; over 26 pairs of synonyms (big/large, quick/fast, gift/present…) it is 0.69.</p>
                        <p>&ldquo;Buy&rdquo; and &ldquo;sell&rdquo; score 0.94, &ldquo;big&rdquo; and &ldquo;large&rdquo; 0.71. Opposites fill the same slots in sentences, and context is all the vectors learned from.</p>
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
