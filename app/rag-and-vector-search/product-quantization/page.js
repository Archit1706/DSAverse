"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    Compass, MousePointer2, HardDrive, Columns3, Binary, Table2, Database, ListChecks, RotateCcw, Unplug, Check, X,
} from 'lucide-react';
import { loadRagData } from '@/lib/ml/embeddings';
import useLoaded from '@/lib/ml/useLoaded';
import { bruteForce, trainPQ, encodePQ, decodePQ, adcTable, adcDistance, searchPQ, squaredL2, recallAtK } from '@/lib/ml/vectorIndex';
import { rankedChoices } from '@/lib/ml/predictChoices';
import { createRng } from '@/lib/random';
import { sequential } from '@/components/ml/colors';
import ShapeTag from '@/components/ml/ShapeTag';
import SourceChip from '@/components/ml/SourceChip';
import InCode from '@/components/ml/InCode';
import Tex from '@/components/math/Tex';
import ParamSlider from '@/components/math/ParamSlider';
import Plane2D, { Point, Segment, Label, usePlane, MATH_COLORS } from '@/components/math/Plane2D';
import GuidedPlayer, {
    useStepPlayback, ExplanationBox, ModeTabs, Misconception, BreakNote, LoadingCard, LoadError, QuizCard, PageHeader,
} from '@/components/ml/GuidedPlayer';
import { usePredict, PredictPrompt } from '@/components/PredictStep';

/* ── what the page computes ───────────────────────────────
   Every codebook here is trained by lib/ml/vectorIndex's trainPQ (k-means on
   each slice) and every distance is its adcTable + adcDistance: a table of
   squared distances from the query's slices to each slice's centroids, then
   one lookup per slice. The tour does it on 40 points in 2D, where the two
   slices are the x and y coordinates and the codebooks can be drawn; the last
   act does it on MiniLM's 384-dimensional page vectors and measures recall@10
   against brute force over the 28 graded questions. */

const N2 = 40;
const KSUB2 = 4;
const K2 = 5;
/* The point seed and query were picked offline from 80 point sets and a grid
   of queries: the four asked points are q's four nearest, sit on different
   grid points, and have ADC distances at least 0.15 from their true ones (two
   over, two under is not required, but some of each); the ADC top 5 differs
   from the exact top 5; and the answers can take the ranks 1, 2, 0, 3 among
   their options without any option going below zero. q sits on no centroid
   line, so every sum has two non-zero terms. */
const POINT_SEED = 48;
const Q2 = [3, 4.4];
const PROMPT_SLOTS = [1, 2, 0, 3];
const DIM = 384;
const M_REAL = 48;
const KSUB_REAL = 16;
const K_REAL = 10;
const RERANK = 30;
const M_GRID = [1, 4, 8, 16, 32, 48, 96];
const XR = [0, 10], YR = [0, 6];
const SUB = ['₀', '₁', '₂', '₃', '₄', '₅', '₆', '₇', '₈', '₉'];

const ACTS = [
    { id: 1, label: 'Memory', icon: HardDrive },
    { id: 2, label: 'Slice and cluster', icon: Columns3 },
    { id: 3, label: 'Encode', icon: Binary },
    { id: 4, label: 'The table', icon: Table2 },
    { id: 5, label: 'Real vectors', icon: Database },
    { id: 6, label: 'Recap', icon: ListChecks },
];

const f2 = (x) => x.toFixed(2);
const f3 = (x) => x.toFixed(3);
const pt = ([x, y]) => `(${x}, ${y})`;
const ids = (list) => list.map(i => `#${i}`);
const listText = (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);
const commas = (n) => n.toLocaleString('en-US');
const bitsFor = (ksub) => Math.ceil(Math.log2(ksub));
const bytesPerCode = (m, ksub) => (m * bitsFor(ksub)) / 8;
const sub = (n) => String(n).split('').map(c => SUB[+c]).join('');

/** Bytes as a short human label: 24 bytes, 310 KB, 1.54 GB … (powers of 1,000). */
function byteLabel(b) {
    const units = [['TB', 1e12], ['GB', 1e9], ['MB', 1e6], ['KB', 1e3]];
    for (const [u, v] of units) if (b >= v) return `${Number((b / v).toPrecision(3))} ${u}`;
    return `${commas(b)} bytes`;
}

/** Seeded points spread over the plane, at least half a unit apart. */
function makePoints(seed, n) {
    const rng = createRng(seed);
    const pts = [];
    for (let guard = 0; pts.length < n && guard < 20000; guard++) {
        const p = [Math.round((0.4 + rng.next() * 9.2) * 10) / 10, Math.round((0.4 + rng.next() * 5.2) * 10) / 10];
        if (pts.every(o => Math.hypot(o[0] - p[0], o[1] - p[1]) >= 0.5)) pts.push(p);
    }
    return pts;
}

/** trainPQ on the 2D points. Each one-number codebook is rounded to one decimal, like the points and
    the query, so every table entry is exact to two decimals and its sums can be checked by hand; and
    sorted, so code 0 is the smallest x (or y). */
function trainToy(points, ksub) {
    const pq = trainPQ(points, 2, ksub, { seed: 1 });
    return { ...pq, codebooks: pq.codebooks.map(book => book.map(c => [Math.round(c[0] * 10) / 10]).sort((a, b) => a[0] - b[0])) };
}

const POINTS2 = makePoints(POINT_SEED, N2);
const PQ2 = trainToy(POINTS2, KSUB2);
const CODES2 = POINTS2.map(p => encodePQ(PQ2, p));
const HAT2 = CODES2.map(c => decodePQ(PQ2, c));
const TABLE2 = adcTable(PQ2, Q2);
const ADC2 = CODES2.map(c => adcDistance(TABLE2, c));
const TRUE2 = POINTS2.map(p => squaredL2(p, Q2));
const byScore = (scores) => scores.map((dist, id) => ({ id, dist })).sort((a, b) => a.dist - b.dist || a.id - b.id);
const EXACT_RANK2 = byScore(TRUE2);
const ADC_RANK2 = byScore(ADC2);
const ASK2 = EXACT_RANK2.slice(0, 4).map(r => r.id);
const MSE2 = POINTS2.reduce((s, p, i) => s + squaredL2(p, HAT2[i]), 0) / N2;

/** Codes for every page, ADC and SDC recall@10 over the 28 questions, and recall after re-scoring the top 30 exactly. */
function measurePQ(rag, m, ksub, exact) {
    const vecs = rag.docVectors;
    const pq = trainPQ(vecs, m, ksub, { seed: 1 });
    const codes = vecs.map(v => encodePQ(pq, v));
    const hats = codes.map(c => decodePQ(pq, c));
    const nq = rag.queryVectors.length;
    let recall = 0, rerank = 0, sdc = 0, nn = 0;
    rag.queryVectors.forEach((q, qi) => {
        const r = searchPQ(pq, codes, q, RERANK);
        recall += recallAtK(r.results.slice(0, K_REAL), exact[qi]);
        if (r.results[0].id === exact[qi][0].id) nn++;
        const rescored = r.results.map(x => ({ id: x.id, dist: squaredL2(vecs[x.id], q) })).sort((a, b) => a.dist - b.dist || a.id - b.id);
        rerank += recallAtK(rescored.slice(0, K_REAL), exact[qi]);
        // Symmetric: encode the query too and compare reconstructions.
        const qHat = decodePQ(pq, encodePQ(pq, q));
        const sym = hats.map((h, id) => ({ id, dist: squaredL2(h, qHat) })).sort((a, b) => a.dist - b.dist || a.id - b.id);
        sdc += recallAtK(sym.slice(0, K_REAL), exact[qi]);
    });
    const distinct = new Set(codes.map(c => c.join(','))).size;
    return { m, ksub, pq, codes, recall: recall / nq, rerank: rerank / nq, sdc: sdc / nq, nn, distinct, bytes: bytesPerCode(m, ksub) };
}

/** The tour's real-vector numbers: m = 48 and the m = 1 break, both with 16 centroids per slice. */
function prepare(rag) {
    const exact = rag.queryVectors.map(q => bruteForce(rag.docVectors, q, K_REAL).results);
    const main = measurePQ(rag, M_REAL, KSUB_REAL, exact);
    const one = measurePQ(rag, 1, KSUB_REAL, exact);
    // The page whose ADC sum the tour spells out: the top ADC hit for the first question.
    const qi = 0;
    const q = rag.queryVectors[qi];
    const table = adcTable(main.pq, q);
    const top = searchPQ(main.pq, main.codes, q, 1).results[0].id;
    const hat = decodePQ(main.pq, main.codes[top]);
    const example = { qi, id: top, codes: main.codes[top], table, adc: adcDistance(table, main.codes[top]), recon: squaredL2(q, hat), truth: squaredL2(q, rag.docVectors[top]) };
    return { exact, main, one, example };
}

function generateSteps(rag, prep) {
    const steps = [];
    const s = (act, data, explanation) => steps.push({ act, actName: ACTS[act - 1].label, ...data, explanation: explanation.trim() });
    const floatBytes = DIM * 4;
    const pqBytes = bytesPerCode(M_REAL, KSUB_REAL);
    const [xs, ys] = PQ2.codebooks.map(book => book.map(c => c[0]));

    // Act 1 — the memory bill
    s(1, { kind: 'memory' },
        `A MiniLM vector is ${DIM} float32 numbers: ${commas(floatBytes)} bytes. This site's ${rag.docs.length} pages take ${byteLabel(floatBytes * rag.docs.length)}; a million passages would take ${byteLabel(floatBytes * 1e6)} and a billion ${byteLabel(floatBytes * 1e9)}, more memory than most machines have. Product quantization stores each vector as m small integers instead: with m = ${M_REAL} and ${KSUB_REAL} centroids per slice, ${pqBytes} bytes — ${floatBytes / pqBytes}× smaller.`);

    // Act 2 — slice and cluster
    s(2, { kind: 'books', show: 'x' },
        `Start small: ${N2} points in 2D. Cut every vector into m = 2 slices — here simply its x and its y — and run k-means on each slice on its own, with ksub = ${KSUB2} centroids (rounded here to one decimal, so the arithmetic below can be checked by hand). The x codebook is ${listText(xs.map(String))}.`);
    s(2, { kind: 'books', show: 'xy' },
        `The y codebook is ${listText(ys.map(String))}. Together they store ${2 * KSUB2} numbers, yet any pair (x centroid, y centroid) is a point a vector can be rebuilt as: ${KSUB2} × ${KSUB2} = ${KSUB2 ** 2} grid points. That is the product in product quantization: m slices of ksub centroids give ksub^m reconstructions — ${KSUB_REAL}^${M_REAL} for MiniLM at m = ${M_REAL}.`);

    // Act 3 — encode
    const ex = ASK2[ASK2.length - 1];
    s(3, { kind: 'encode', focus: ex },
        `Encoding replaces each slice with the id of its nearest centroid. Point #${ex} at ${pt(POINTS2[ex])} has x nearest x${sub(CODES2[ex][0])} = ${xs[CODES2[ex][0]]} and y nearest y${sub(CODES2[ex][1])} = ${ys[CODES2[ex][1]]}, so it is stored as the codes (${CODES2[ex][0]}, ${CODES2[ex][1]}): two ${bitsFor(KSUB2)}-bit ids, ${2 * bitsFor(KSUB2)} bits instead of two 32-bit floats.`);
    s(3, { kind: 'encode', focus: null },
        `Every point moves to its grid point. The mean squared error, the average of ‖x − x̂‖², is ${f3(MSE2)}: the precision PQ gives up for memory. More centroids per slice, or more slices, shrink it.`);

    // Act 4 — the table, and ADC
    s(4, { kind: 'table', reveal: null },
        `A query is never encoded. For each slice, compute its squared distance to every centroid in that slice's codebook: a table of m × ksub = 2 × ${KSUB2} numbers. Row x holds (${Q2[0]} − x_c)², row y holds (${Q2[1]} − y_c)². This is computed once per query.`);
    let prev = null;
    const reveal = (id) => {
        const [a, b] = CODES2[id];
        const t0 = TABLE2[0][a], t1 = TABLE2[1][b];
        return `#${id}: T[x][${a}] + T[y][${b}] = ${f2(t0)} + ${f2(t1)} = ${f2(t0 + t1)}, exactly the squared distance from q to its grid point. Its true squared distance is ${f2(TRUE2[id])}. `;
    };
    ASK2.forEach((id, i) => {
        s(4, { kind: 'table', reveal: prev, ask: id, slot: PROMPT_SLOTS[i % PROMPT_SLOTS.length] },
            `${prev !== null ? reveal(prev) : ''}Point #${id} at ${pt(POINTS2[id])} is stored as codes (${CODES2[id][0]}, ${CODES2[id][1]}). Its ADC distance is the sum of one entry from each row of the table.`);
        prev = id;
    });
    const adcTop = ADC_RANK2.slice(0, K2).map(r => r.id), exactTop = EXACT_RANK2.slice(0, K2).map(r => r.id);
    const missed = exactTop.filter(id => !adcTop.includes(id)), extra = adcTop.filter(id => !exactTop.includes(id));
    const sameSet = !missed.length;
    s(4, { kind: 'rank', reveal: prev },
        `${reveal(prev)}Every point is scored this way: two lookups and one addition, without reading a coordinate. The ADC top ${K2} is ${listText(ids(adcTop))}; the exact top ${K2} is ${listText(ids(exactTop))}. ${sameSet
            ? 'The same points, in a different order: points that share a grid point tie, and close calls flip.'
            : `${listText(ids(missed))} ${missed.length === 1 ? 'drops' : 'drop'} out — ${missed.length === 1 ? `its grid point is farther from q than #${missed[0]} itself` : 'their grid points are farther from q than the points themselves'} — and ${listText(ids(extra))} ${extra.length === 1 ? 'takes its place' : 'take their places'}.`}`);

    // Act 5 — real vectors
    const e = prep.example, mn = prep.main, one = prep.one;
    s(5, { kind: 'real', part: 'codes' },
        `On MiniLM: ${DIM} dimensions cut into m = ${M_REAL} slices of ${DIM / M_REAL}, each with a codebook of ${KSUB_REAL} centroids trained on the ${rag.docs.length} pages. Every page becomes ${M_REAL} codes of ${bitsFor(KSUB_REAL)} bits. For the question “${rag.queries[e.qi].text}” the table holds ${M_REAL} × ${KSUB_REAL} = ${M_REAL * KSUB_REAL} distances. Its top page, “${rag.docs[e.id].title}”, scores ${f3(e.adc)}: ${M_REAL} lookups added up, equal to the squared distance from q to the page's reconstruction (${f3(e.recon)}). The true squared distance is ${f3(e.truth)}.`);
    s(5, { kind: 'real', part: 'recall' },
        `Averaged over the 28 questions, PQ at ${mn.bytes} bytes per page finds ${f3(mn.recall)} of the true top 10 and the true nearest page for ${mn.nn} of 28. The usual fix is cheap: take the top ${RERANK} by ADC and re-score only those with the exact vectors, which lifts recall@10 to ${f3(mn.rerank)}. With one slice (m = 1) every page is one of ${one.distinct} centroids and recall@10 falls to ${f3(one.recall)}.`);
    s(5, { kind: 'real', part: 'sweep' },
        `The table above trains codebooks for m from 1 to 96 (${KSUB_REAL} centroids each) and measures the same two numbers. Every slice added costs half a byte per page and buys back some recall; re-scoring the top ${RERANK} recovers most of the rest at every size.`);

    // Act 6 — recap
    s(6, { kind: 'recap' },
        'Product quantization cuts every vector into m slices, clusters each slice into ksub centroids, and stores only the centroid ids: m·log₂(ksub) bits per vector. A query stays exact and builds one m × ksub table; every stored vector then costs m lookups and additions. The distances are approximate, so systems re-score a short list with the full vectors. Next: keyword search, which needs no vectors at all.');
    return steps;
}

function predictFor(step, next) {
    if (!next || step.kind !== 'table' || step.ask === undefined || step.ask === null) return null;
    const id = step.ask;
    const [a, b] = CODES2[id];
    const answer = TABLE2[0][a] + TABLE2[1][b];
    const near = (c) => [c - 1, c + 1].filter(x => x >= 0 && x < KSUB2);
    const slips = [
        TRUE2[id],                                          // the true distance, not the table's
        ...near(a).map(c => TABLE2[0][c] + TABLE2[1][b]),    // the wrong x column
        ...near(b).map(c => TABLE2[0][a] + TABLE2[1][c]),    // the wrong y column
        TABLE2[0][b] + TABLE2[1][a],                         // codes read the wrong way round
    ];
    const { options, correct } = rankedChoices(answer, slips, { slot: step.slot, step: 0.5, fmt: f2 });
    return {
        question: `What is #${id}'s ADC distance, T[x][${a}] + T[y][${b}]?`,
        options,
        correct,
        because: `Row x, column ${a} holds ${f2(TABLE2[0][a])}; row y, column ${b} holds ${f2(TABLE2[1][b])}. Their sum is ${f2(answer)}. The true squared distance, ${f2(TRUE2[id])}, is not in the table at all.`,
    };
}

function formulaFor(step, prep) {
    if (!step) return '';
    if (step.kind === 'memory') {
        return String.raw`${DIM} \times 4 \text{ bytes} = ${commas(DIM * 4)} \quad\longrightarrow\quad m \cdot \log_2 k_{sub} = ${M_REAL} \cdot ${bitsFor(KSUB_REAL)} \text{ bits} = ${bytesPerCode(M_REAL, KSUB_REAL)} \text{ bytes}`;
    }
    if (step.kind === 'books') return String.raw`k_{sub}^{\,m} = ${KSUB2}^{2} = ${KSUB2 ** 2} \text{ reconstructions from } m \cdot k_{sub} = ${2 * KSUB2} \text{ stored centroids}`;
    if (step.kind === 'encode') {
        if (step.focus === null) return String.raw`\text{MSE} = \tfrac{1}{${N2}} \sum_i \lVert x_i - \hat{x}_i \rVert^2 = ${f3(MSE2)}`;
        const id = step.focus, [a, b] = CODES2[id];
        return String.raw`\text{code}_j(x) = \arg\min_c \lVert x_j - c_{j,c} \rVert^2: \quad x_{${id}} = ${pt(POINTS2[id])} \mapsto (${a}, ${b}), \quad \hat{x}_{${id}} = ${pt(HAT2[id])}`;
    }
    if (step.kind === 'table' || step.kind === 'rank') {
        const id = step.reveal;
        if (id === null || id === undefined) return String.raw`T[j][c] = \lVert q_j - c_{j,c} \rVert^2, \qquad \text{ADC}(q, x) = \sum_j T[j][\text{code}_j(x)] = \lVert q - \hat{x} \rVert^2`;
        const [a, b] = CODES2[id];
        return String.raw`\text{ADC}(q, x_{${id}}) = T[x][${a}] + T[y][${b}] = ${f2(TABLE2[0][a])} + ${f2(TABLE2[1][b])} = ${f2(ADC2[id])} \quad \text{vs} \quad \lVert q - x_{${id}} \rVert^2 = ${f2(TRUE2[id])}`;
    }
    if (step.kind === 'real') {
        const e = prep.example;
        return String.raw`\sum_{j=1}^{${M_REAL}} T[j][\text{code}_j] = ${f3(e.adc)} = \lVert q - \hat{x} \rVert^2, \qquad \lVert q - x \rVert^2 = ${f3(e.truth)}`;
    }
    return String.raw`\text{ADC}(q, x) = \sum_{j=1}^{m} T[j][\text{code}_j(x)], \qquad T \in \mathbb{R}^{m \times k_{sub}}`;
}

const quizQuestions = [
    {
        question: 'A 384-dimensional float32 vector is product-quantized with m = 48 slices and 256 centroids per slice. How many bytes does its code take?',
        options: ['384', '1,536', '48', '6'],
        correct: 2,
        explanation: '256 centroids need log₂ 256 = 8 bits, one byte, per slice; 48 slices make 48 bytes, against 384 × 4 = 1,536 bytes for the floats — 32 times smaller.',
    },
    {
        question: 'In asymmetric distance computation (ADC), what gets quantized?',
        options: [
            'Only the stored vectors; the query stays exact and is compared through a table of distances to the centroids',
            'The query and the stored vectors alike, and their codes are compared',
            'Only the query',
            'Nothing: the table stores every exact distance',
        ],
        correct: 0,
        explanation: 'The query is compared with each slice\'s centroids directly, so only the stored side carries quantization error. Encoding the query too (symmetric distance) adds a second error: on MiniLM, with 48 slices of 16 centroids, recall@10 drops from 0.696 to 0.646.',
    },
    {
        question: 'Why does PQ search build a table for each query?',
        options: [
            'To store the query in compressed form',
            'So that every stored vector\'s distance becomes m lookups and m − 1 additions, with no multiplications',
            'To sort the stored vectors by their codes',
            'To train the codebooks on the query',
        ],
        correct: 1,
        explanation: 'The table holds the squared distance from each query slice to each centroid. A stored vector is a list of centroid ids, so its distance is the sum of one table entry per slice — m lookups, however many dimensions the vectors have.',
    },
];

const codeExample = `import numpy as np
rng = np.random.default_rng(0)
X = rng.standard_normal((2000, 64)).astype(np.float32)   # 2,000 vectors, 64 dims
q = rng.standard_normal(64).astype(np.float32)
m, ksub = 8, 16                                          # 8 slices of 8 dims, 16 centroids each
d = X.shape[1] // m

def kmeans(S, k, iters=20):
    C = S[rng.choice(len(S), k, replace=False)]
    for _ in range(iters):
        a = ((S[:, None] - C) ** 2).sum(2).argmin(1)
        C = np.array([S[a == j].mean(0) if (a == j).any() else C[j] for j in range(k)])
    return C

books = [kmeans(X[:, j*d:(j+1)*d], ksub) for j in range(m)]
codes = np.stack([((X[:, j*d:(j+1)*d, None] - books[j].T) ** 2).sum(1).argmin(1)
                  for j in range(m)], 1).astype(np.uint8)
T = np.stack([((q[j*d:(j+1)*d] - books[j]) ** 2).sum(1) for j in range(m)])   # m x ksub
adc = T[np.arange(m), codes].sum(1)                       # m lookups per vector
x_hat = np.concatenate([books[j][codes[:, j]] for j in range(m)], 1)
print(np.allclose(adc, ((q - x_hat) ** 2).sum(1)))        # True
print(X[0].nbytes, codes[0].nbytes)                       # 256 8
true = ((X - q) ** 2).sum(1)
exact10 = set(np.argsort(true)[:10])
print(len(set(np.argsort(adc)[:10]) & exact10))          # 2 of the true top 10, from codes alone
short = np.argsort(adc)[:100]                             # a short list from the codes ...
print(len(set(short[np.argsort(true[short])[:10]]) & exact10))   # 7, re-scored exactly
# Random Gaussian data has no structure for the codebooks to learn; real embeddings
# do far better: at m = 48 this page finds 0.70 of MiniLM's top 10 from codes alone.`;

/* ── scenes ─────────────────────────────────────────────── */

const XC = MATH_COLORS.i;          // x slice
const YC = MATH_COLORS.j;          // y slice
const Q_COLOR = MATH_COLORS.result;

function GridPoint({ at, color = '#e2e8f0', size = 4 }) {
    const { toScreen } = usePlane();
    const [x, y] = toScreen(at);
    return <rect x={x - size} y={y - size} width={2 * size} height={2 * size} transform={`rotate(45 ${x} ${y})`} fill="none" stroke={color} strokeWidth={1.5} />;
}

function Ring({ at, r = 9, color, width = 2 }) {
    const { toScreen } = usePlane();
    const [x, y] = toScreen(at);
    return <circle cx={x} cy={y} r={r} fill="none" stroke={color} strokeWidth={width} />;
}

/** The 2D points with their codebooks drawn as lines and, optionally, the grid, snaps and the query. */
function ToyPlane({ pq, points, codes, show = 'xy', grid = false, snaps = 'none', focus = null, q = null, rings = [], onDragQ, ariaLabel }) {
    const [xs, ys] = pq.codebooks.map(book => book.map(c => c[0]));
    const hats = codes.map(c => decodePQ(pq, c));
    return (
        <Plane2D xRange={XR} yRange={YR} grid={1} axes={false} tickLabels={false} ariaLabel={ariaLabel}>
            {xs.map((x, c) => <Segment key={`x${c}`} from={[x, 0]} to={[x, 6]} color={XC} width={1.5} dashed opacity={0.75} />)}
            {xs.map((x, c) => <Label key={`xl${c}`} at={[x, 6]} dx={3} dy={12} size={11} color={XC}>{`x${sub(c)}`}</Label>)}
            {show === 'xy' && ys.map((y, c) => <Segment key={`y${c}`} from={[0, y]} to={[10, y]} color={YC} width={1.5} dashed opacity={0.75} />)}
            {show === 'xy' && ys.map((y, c) => <Label key={`yl${c}`} at={[0, y]} dx={3} dy={-4} size={11} color={YC}>{`y${sub(c)}`}</Label>)}
            {grid && xs.flatMap((x, a) => ys.map((y, b) => <GridPoint key={`g${a}-${b}`} at={[x, y]} color="#cbd5e1" />))}
            {points.map((p, id) => (snaps === 'all' || (snaps === 'focus' && id === focus))
                ? <Segment key={`s${id}`} from={p} to={hats[id]} color={id === focus ? MATH_COLORS.a : '#64748b'} width={id === focus ? 2.5 : 1.2} /> : null)}
            {points.map((p, id) => <Point key={id} at={p} r={id === focus ? 5.5 : 3.5} color={id === focus ? MATH_COLORS.a : '#94a3b8'} />)}
            {rings.map(({ id, color }) => <Ring key={`r${id}-${color}`} at={points[id]} color={color} />)}
            {focus !== null && <Label at={points[focus]} dx={8} dy={-8} size={11} color={MATH_COLORS.a} weight={700}>{`#${focus}`}</Label>}
            {q && <Point at={q} r={7} color={Q_COLOR} onDrag={onDragQ} snap={0.1} ariaLabel="Query q" />}
            {q && <Label at={q} dx={9} dy={-9} color={Q_COLOR} weight={700}>q</Label>}
        </Plane2D>
    );
}

/** The 2 × ksub table for the toy, with optional highlighted cells. */
function ToyTable({ pq, table, highlight = null, q }) {
    const [xs, ys] = pq.codebooks.map(book => book.map(c => c[0]));
    const rows = [['x', XC, xs, table[0], q[0]], ['y', YC, ys, table[1], q[1]]];
    return (
        <div className="overflow-x-auto">
            <table className="text-xs font-mono w-full">
                <thead>
                    <tr className="text-slate-500">
                        <th className="text-left font-medium py-1 pr-2">T</th>
                        {table[0].map((_, c) => <th key={c} className="font-medium py-1 px-1 text-right">c = {c}</th>)}
                    </tr>
                </thead>
                <tbody>
                    {rows.map(([name, color, cents, row, qv], j) => (
                        <tr key={name} className="border-t border-slate-800">
                            <td className="py-1.5 pr-2" style={{ color }}>{name}</td>
                            {row.map((v, c) => {
                                const on = highlight && highlight[j] === c;
                                return (
                                    <td key={c} className={`py-1.5 px-1 text-right ${on ? 'bg-pink-500/20 text-pink-100 rounded' : 'text-slate-300'}`}>
                                        <span className="block">{f2(v)}</span>
                                        <span className="block text-[10px] text-slate-500">({qv} − {cents[c]})²</span>
                                    </td>
                                );
                            })}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

function MemoryScene({ rag }) {
    const floatBytes = DIM * 4, pq = bytesPerCode(M_REAL, KSUB_REAL);
    const rows = [[`${rag.docs.length} pages`, rag.docs.length], ['1 million', 1e6], ['1 billion', 1e9]];
    return (
        <div className="w-full space-y-4">
            <div className="space-y-2">
                {[['float32', floatBytes, 'bg-slate-500'], [`PQ, m = ${M_REAL}, ${KSUB_REAL} centroids`, pq, 'bg-pink-400']].map(([label, b, cls]) => (
                    <div key={label}>
                        <div className="flex justify-between text-xs text-slate-400 mb-1"><span>{label}</span><span className="font-mono">{commas(b)} bytes per vector</span></div>
                        <div className="h-4 bg-slate-800 rounded overflow-hidden"><div className={`h-full ${cls}`} style={{ width: `${Math.max(0.6, (b / floatBytes) * 100)}%` }} /></div>
                    </div>
                ))}
            </div>
            <table className="w-full text-xs">
                <thead><tr className="text-slate-500 text-left border-b border-slate-700/50"><th className="py-1 font-medium">Vectors</th><th className="py-1 font-medium text-right">float32</th><th className="py-1 font-medium text-right">PQ codes</th></tr></thead>
                <tbody>
                    {rows.map(([label, n]) => (
                        <tr key={label} className="border-b border-slate-800/80 text-slate-300 font-mono">
                            <td className="py-1.5 font-sans">{label}</td>
                            <td className="py-1.5 text-right">{byteLabel(n * floatBytes)}</td>
                            <td className="py-1.5 text-right text-pink-200">{byteLabel(n * pq)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
            <p className="text-[11px] text-slate-500">PQ also stores its codebooks once: {M_REAL} × {KSUB_REAL} centroids of {DIM / M_REAL} floats = {commas(M_REAL * KSUB_REAL * (DIM / M_REAL) * 4)} bytes, whatever the number of vectors.</p>
        </div>
    );
}

function ToyScene({ step }) {
    const k = step.kind;
    const askOrReveal = step.ask ?? step.reveal ?? null;
    const focus = k === 'encode' ? step.focus : (k === 'table' || k === 'rank') ? askOrReveal : null;
    const highlight = (k === 'table' || k === 'rank') && step.reveal !== null && step.reveal !== undefined ? CODES2[step.reveal] : null;
    const rings = k === 'rank'
        ? [...EXACT_RANK2.slice(0, K2).map(r => ({ id: r.id, color: '#4ade80' })), ...ADC_RANK2.slice(0, K2).map(r => ({ id: r.id, color: Q_COLOR }))]
        : [];
    return (
        <div className="grid grid-cols-1 xl:grid-cols-5 gap-4 items-start w-full">
            <div className="xl:col-span-3">
                <ToyPlane pq={PQ2} points={POINTS2} codes={CODES2} show={k === 'books' ? step.show : 'xy'} grid={k !== 'books' || step.show === 'xy'}
                    snaps={k === 'encode' ? (step.focus === null ? 'all' : 'focus') : (k === 'table' || k === 'rank') && focus !== null ? 'focus' : 'none'}
                    focus={focus} q={k === 'table' || k === 'rank' ? Q2 : null} rings={rings} ariaLabel="Points, codebooks and the reconstruction grid" />
            </div>
            <div className="xl:col-span-2 space-y-3">
                {(k === 'table' || k === 'rank') ? (
                    <>
                        <div className="flex items-center gap-2 text-xs text-slate-400"><ShapeTag names={['m', 'ksub']} shape={[2, KSUB2]} /><span>the table for q = {pt(Q2)}</span></div>
                        <ToyTable pq={PQ2} table={TABLE2} highlight={highlight} q={Q2} />
                        {k === 'rank' && (
                            <div className="grid grid-cols-2 gap-2 text-xs">
                                {[['ADC top 5', ADC_RANK2, ADC2, 'text-pink-200'], ['Exact top 5', EXACT_RANK2, TRUE2, 'text-emerald-300']].map(([title, rank, , cls]) => (
                                    <div key={title} className="bg-slate-800/40 rounded-lg p-2 border border-slate-700/50">
                                        <p className="text-[11px] text-slate-400 mb-1">{title}</p>
                                        {rank.slice(0, K2).map(r => <p key={r.id} className={`font-mono flex justify-between ${cls}`}><span>#{r.id}</span><span>{f2(r.dist)}</span></p>)}
                                    </div>
                                ))}
                            </div>
                        )}
                        <p className="text-[11px] text-slate-500">{k === 'rank' ? 'Rings: pink the ADC top 5, green the exact top 5.' : 'Diamonds: the grid points vectors are rebuilt as. Pink cells: the last sum.'}</p>
                    </>
                ) : (
                    <div className="space-y-2 text-xs">
                        <div className="flex items-center gap-2 text-slate-400"><ShapeTag names={['points', 'd']} shape={[N2, 2]} /><span>→ codes</span><ShapeTag names={['points', 'm']} shape={[N2, 2]} /></div>
                        {PQ2.codebooks.map((book, j) => (
                            <p key={j} className="font-mono" style={{ color: j ? YC : XC }}>
                                {j ? 'y' : 'x'} codebook: {book.map((c, i) => `${j ? 'y' : 'x'}${sub(i)} = ${c[0]}`).join(', ')}
                            </p>
                        ))}
                        {k === 'encode' && step.focus !== null && (
                            <p className="text-slate-300">#{step.focus} {pt(POINTS2[step.focus])} → codes ({CODES2[step.focus].join(', ')}) → rebuilt as {pt(HAT2[step.focus])}</p>
                        )}
                        {k === 'encode' && step.focus === null && <p className="text-slate-300">MSE = {f3(MSE2)} over {N2} points</p>}
                    </div>
                )}
            </div>
        </div>
    );
}

/** A m × ksub table as coloured cells (columns are slices), with each slice's chosen centroid outlined. */
function TableStrip({ table, codes, cols = table.length }) {
    const ksub = table[0].length;
    const cw = 11, ch = 8, left = 22, top = 4;
    const all = table.slice(0, cols).flat();
    const lo = Math.min(...all), hi = Math.max(...all);
    const W = left + cols * cw, H = top + ksub * ch + 14;
    return (
        <div className="overflow-x-auto">
            <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', minWidth: Math.min(W, 340) }} role="img" aria-label={`Distance table, ${cols} slices by ${ksub} centroids`}>
                {table.slice(0, cols).map((row, j) => row.map((v, c) => (
                    <rect key={`${j}-${c}`} x={left + j * cw} y={top + c * ch} width={cw - 1} height={ch - 1} fill={sequential(1 - (v - lo) / (hi - lo || 1))} />
                )))}
                {codes.slice(0, cols).map((c, j) => <rect key={`o${j}`} x={left + j * cw - 0.5} y={top + c * ch - 0.5} width={cw} height={ch} fill="none" stroke="#f8fafc" strokeWidth={1.4} />)}
                <text x={0} y={top + 7} fill="#64748b" fontSize={7}>c=0</text>
                <text x={0} y={top + ksub * ch - 1} fill="#64748b" fontSize={7}>c={ksub - 1}</text>
                <text x={left} y={H - 2} fill="#64748b" fontSize={7}>slice 1</text>
                <text x={W - 1} y={H - 2} fill="#64748b" fontSize={7} textAnchor="end">slice {cols}</text>
            </svg>
        </div>
    );
}

function SweepTable({ rows, pending }) {
    return (
        <div className="space-y-2">
            <table className="w-full text-xs">
                <thead>
                    <tr className="text-slate-500 text-left border-b border-slate-700/50">
                        <th className="py-1 pr-2 font-medium">m</th>
                        <th className="py-1 pr-2 font-medium text-right">Bytes</th>
                        <th className="py-1 pr-2 font-medium text-right">Smaller</th>
                        <th className="py-1 pr-2 font-medium text-right">Recall@10</th>
                        <th className="py-1 font-medium text-right">Re-scored</th>
                    </tr>
                </thead>
                <tbody>
                    {M_GRID.map(m => {
                        const r = rows[m];
                        return (
                            <tr key={m} className={`border-b border-slate-800/80 font-mono ${m === M_REAL ? 'text-pink-100' : 'text-slate-300'}`}>
                                <td className="py-1 pr-2">{m}</td>
                                <td className="py-1 pr-2 text-right">{bytesPerCode(m, KSUB_REAL)}</td>
                                <td className="py-1 pr-2 text-right">{(DIM * 4) / bytesPerCode(m, KSUB_REAL)}×</td>
                                <td className="py-1 pr-2 text-right">{r ? f3(r.recall) : '…'}</td>
                                <td className="py-1 text-right">{r ? f3(r.rerank) : '…'}</td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
            <div className="space-y-1">
                {M_GRID.map(m => rows[m] && (
                    <div key={m} className="flex items-center gap-2 text-[11px]">
                        <span className="w-6 font-mono text-slate-500 text-right">{m}</span>
                        <div className="flex-1 h-3 bg-slate-800 rounded relative overflow-hidden">
                            <div className="absolute inset-y-0 left-0 bg-slate-600" style={{ width: `${rows[m].rerank * 100}%` }} />
                            <div className="absolute inset-y-0 left-0 bg-pink-400" style={{ width: `${rows[m].recall * 100}%` }} />
                        </div>
                    </div>
                ))}
            </div>
            <p className="text-[11px] text-slate-500">
                {pending ? 'Training codebooks… ' : ''}Pink: recall@10 from the codes alone. Grey: after re-scoring the top {RERANK} with the exact vectors. {KSUB_REAL} centroids per slice, 28 questions.
            </p>
        </div>
    );
}

/** Trains the m sweep one setting per tick, so the page keeps responding; results are cached by key. */
function useSweep(rag, prep, cache, enabled) {
    const [rows, setRows] = useState(() => ({ [M_REAL]: prep.main, 1: prep.one }));
    useEffect(() => {
        if (!enabled) return undefined;
        const todo = M_GRID.filter(m => !rows[m]);
        if (!todo.length) return undefined;
        const t = setTimeout(() => {
            const m = todo[0];
            const key = `${m}/${KSUB_REAL}`;
            const r = cache.current.get(key) ?? measurePQ(rag, m, KSUB_REAL, prep.exact);
            cache.current.set(key, r);
            setRows(prev => ({ ...prev, [m]: r }));
        }, 40);
        return () => clearTimeout(t);
    }, [enabled, rows, rag, prep, cache]);
    return { rows, pending: M_GRID.some(m => !rows[m]) };
}

function RealScene({ rag, prep, part, cache }) {
    const sweep = useSweep(rag, prep, cache, part === 'sweep');
    const e = prep.example, mn = prep.main;
    if (part === 'sweep') return <div className="w-full"><SweepTable rows={sweep.rows} pending={sweep.pending} /></div>;
    return (
        <div className="space-y-3 w-full">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                <ShapeTag names={['pages', 'd']} shape={[rag.docs.length, DIM]} /><span>→</span>
                <ShapeTag names={['pages', 'm']} shape={[rag.docs.length, M_REAL]} />
                <ShapeTag names={['m', 'ksub', 'd/m']} shape={[M_REAL, KSUB_REAL, DIM / M_REAL]} label="codebooks" />
            </div>
            {part === 'codes' ? (
                <>
                    <p className="text-xs text-slate-400">“{rag.docs[e.id].title}” as {M_REAL} codes:</p>
                    <div className="flex flex-wrap gap-1">
                        {e.codes.map((c, j) => <span key={j} className="font-mono text-[11px] w-6 text-center py-0.5 rounded bg-slate-800 text-pink-200 border border-slate-700">{c}</span>)}
                    </div>
                    <div className="flex items-center gap-2 text-xs text-slate-400"><ShapeTag names={['m', 'ksub']} shape={[M_REAL, KSUB_REAL]} /><span>table for “{rag.queries[e.qi].text}”: brighter is closer; outlined, the page&apos;s codes</span></div>
                    <TableStrip table={e.table} codes={e.codes} />
                    <div className="grid grid-cols-3 gap-2 text-center">
                        {[[f3(e.adc), `sum of ${M_REAL} outlined cells`], [f3(e.recon), '‖q − x̂‖², the reconstruction'], [f3(e.truth), '‖q − x‖², the true distance']].map(([v, l]) => (
                            <div key={l} className="bg-slate-800/40 rounded-lg p-2 border border-slate-700/50">
                                <p className="text-lg font-bold text-pink-200 font-mono">{v}</p>
                                <p className="text-[11px] text-slate-500">{l}</p>
                            </div>
                        ))}
                    </div>
                </>
            ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                    {[[f3(mn.recall), `recall@10, ${mn.bytes} bytes per page`], [`${mn.nn}/28`, 'true nearest page first'], [f3(mn.rerank), `recall@10, top ${RERANK} re-scored`], [f3(prep.one.recall), `recall@10 with m = 1 (${prep.one.distinct} codes)`]].map(([v, l]) => (
                        <div key={l} className="bg-slate-800/40 rounded-xl p-3 border border-pink-500/30">
                            <p className="text-2xl font-bold text-pink-200">{v}</p>
                            <p className="text-[11px] text-slate-500">{l}</p>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

function Recap({ prep }) {
    const mn = prep.main;
    const cards = [
        ['Slice, cluster, store ids', 'Each vector is cut into m slices; each slice is replaced by the id of its nearest centroid. m·log₂(ksub) bits per vector.'],
        ['A product of codebooks', 'm codebooks of ksub centroids rebuild ksub^m different vectors, though only m·ksub centroids are stored.'],
        ['The query stays exact', 'One m × ksub table of distances per query; every stored vector then costs m lookups and additions.'],
        ['Approximate, then re-score', `On MiniLM at ${mn.bytes} bytes per page, codes alone found ${f3(mn.recall)} of the true top 10; re-scoring the top ${RERANK} with the exact vectors brought it to ${f3(mn.rerank)}.`],
    ];
    return (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
            {cards.map(([t, b]) => (
                <div key={t} className="bg-slate-800/40 rounded-lg p-4 border border-slate-700/50">
                    <p className="text-sm font-semibold text-pink-300 mb-1">{t}</p>
                    <p className="text-xs text-slate-400 leading-relaxed">{b}</p>
                </div>
            ))}
        </div>
    );
}

function VisualizationPanel({ step, rag, prep, cache }) {
    if (!step) return null;
    if (step.kind === 'memory') return <MemoryScene rag={rag} />;
    if (step.kind === 'real') return <RealScene rag={rag} prep={prep} part={step.part} cache={cache} />;
    if (step.kind === 'recap') return <Recap prep={prep} />;
    return <ToyScene step={step} />;
}

/* ── explore ────────────────────────────────────────────── */

function Explore2D({ state, setState }) {
    const { q, ksub, k } = state;
    const pq = useMemo(() => trainToy(POINTS2, ksub), [ksub]);
    const codes = useMemo(() => POINTS2.map(p => encodePQ(pq, p)), [pq]);
    const table = adcTable(pq, q);
    const adc = codes.map(c => adcDistance(table, c));
    const exactTop = byScore(POINTS2.map(p => squaredL2(p, q))).slice(0, k);
    const adcTop = byScore(adc).slice(0, k);
    const recall = recallAtK(adcTop, exactTop);
    const mse = POINTS2.reduce((s, p, i) => s + squaredL2(p, decodePQ(pq, codes[i])), 0) / N2;
    const set = (patch) => setState(s => ({ ...s, ...patch }));
    const rings = [...exactTop.map(r => ({ id: r.id, color: '#4ade80' })), ...adcTop.map(r => ({ id: r.id, color: Q_COLOR }))];
    return (
        <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-6 space-y-4">
            <p className="text-xs text-slate-400">Drag q (or focus it and use the arrow keys). Green rings: the exact top {k}. Pink rings: the top {k} by ADC.</p>
            <div className="grid grid-cols-1 md:grid-cols-5 gap-4 items-start">
                <div className="md:col-span-3">
                    <ToyPlane pq={pq} points={POINTS2} codes={codes} grid q={q} rings={rings}
                        onDragQ={(p) => set({ q: [Math.max(0, Math.min(10, p[0])), Math.max(0, Math.min(6, p[1]))] })} ariaLabel="Explore: drag the query" />
                    <p className="text-xs text-center font-mono text-slate-400 mt-1">q = {pt(q.map(x => Number(x.toFixed(2))))}</p>
                </div>
                <div className="md:col-span-2 space-y-3">
                    <ParamSlider label="ksub, centroids per slice" value={ksub} onChange={(v) => set({ ksub: v })} min={2} max={8} accent="pink" />
                    <ParamSlider label="k" value={k} onChange={(v) => set({ k: v })} min={1} max={8} accent="pink" />
                    <div className="grid grid-cols-3 gap-2 text-center">
                        {[[`${Math.round(recall * k)}/${k}`, `recall@${k}`], [`${ksub * ksub}`, 'grid points'], [f3(mse), 'MSE']].map(([v, l]) => (
                            <div key={l} className="bg-slate-800/40 rounded-lg p-2 border border-slate-700/50">
                                <p className="text-lg font-bold text-pink-200 font-mono">{v}</p>
                                <p className="text-[11px] text-slate-500">{l}</p>
                            </div>
                        ))}
                    </div>
                    <ToyTable pq={pq} table={table} q={q.map(x => Number(x.toFixed(2)))} />
                </div>
            </div>
        </div>
    );
}

function ExploreReal({ rag, prep, cache, state, setState }) {
    const { qi, m, ksub, rescore, brokenFrom } = state;
    const key = `${m}/${ksub}`;
    const [, bump] = useState(0);
    const ready = cache.current.get(key);
    useEffect(() => {
        if (ready) return undefined;
        const t = setTimeout(() => {
            cache.current.set(key, measurePQ(rag, m, ksub, prep.exact));
            bump(x => x + 1);
        }, 40);
        return () => clearTimeout(t);
    }, [ready, key, rag, m, ksub, prep, cache]);
    const set = (patch) => setState(s => ({ ...s, ...patch }));
    const vecs = rag.docVectors;
    const q = rag.queryVectors[qi];
    const exact = prep.exact[qi];
    const res = useMemo(() => {
        if (!ready) return null;
        const r = searchPQ(ready.pq, ready.codes, q, RERANK).results;
        const list = rescore
            ? r.map(x => ({ id: x.id, dist: squaredL2(vecs[x.id], q) })).sort((a, b) => a.dist - b.dist || a.id - b.id)
            : r;
        return list.slice(0, K_REAL);
    }, [ready, q, rescore, vecs]);
    const truth = new Set(exact.map(r => r.id));
    const found = new Set(res ? res.map(r => r.id) : []);
    const select = (label, value, options, onChange) => (
        <label className="flex items-center gap-2 text-xs text-slate-400">
            {label}
            <select value={value} onChange={e => onChange(Number(e.target.value))} className="bg-slate-800 border border-slate-700 rounded px-2 py-1 text-slate-100">
                {options.map(o => <option key={o} value={o}>{o}</option>)}
            </select>
        </label>
    );
    return (
        <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3">
                    {select('m', m, M_GRID, (v) => set({ m: v, brokenFrom: null }))}
                    {select('ksub', ksub, [4, 16], (v) => set({ ksub: v }))}
                    <label className="flex items-center gap-1.5 text-xs text-slate-300">
                        <input type="checkbox" checked={rescore} onChange={e => set({ rescore: e.target.checked })} className="accent-pink-500" />
                        Re-score the top {RERANK} exactly
                    </label>
                </div>
                {brokenFrom !== null ? (
                    <button onClick={() => set({ m: brokenFrom, brokenFrom: null })} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700">
                        <RotateCcw className="h-4 w-4" />Repair
                    </button>
                ) : (
                    <button onClick={() => set({ m: 1, brokenFrom: m === 1 ? M_REAL : m })} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-200 border border-amber-500/30 hover:bg-amber-500/25">
                        <Unplug className="h-4 w-4" />One slice (m = 1)
                    </button>
                )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <label className="text-xs text-slate-400" htmlFor="pq-query">Question</label>
                <select id="pq-query" value={qi} onChange={e => set({ qi: Number(e.target.value) })}
                    className="min-w-0 max-w-full flex-1 bg-slate-800 border border-slate-700 rounded px-2 py-1.5 text-xs text-slate-100">
                    {rag.queries.map((x, i) => <option key={x.id} value={i}>{x.text}</option>)}
                </select>
            </div>
            {brokenFrom !== null && ready && (
                <BreakNote>
                    With one slice, PQ is plain k-means: every page is replaced by one of {ksub} centroids, so only {ready.distinct} different vectors remain and pages sharing a centroid tie. Mean recall@10 over the 28 questions falls to {f3(ready.recall)}; with m = {brokenFrom} it is {cache.current.get(`${brokenFrom}/${ksub}`) ? f3(cache.current.get(`${brokenFrom}/${ksub}`).recall) : '…'}.
                </BreakNote>
            )}
            {!ready ? <LoadingCard text={`Training ${m} codebooks of ${ksub} centroids…`} rows={2} /> : (
                <>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                        <ShapeTag names={['pages', 'm']} shape={[rag.docs.length, m]} />
                        <ShapeTag names={['m', 'ksub']} shape={[m, ksub]} label="table" />
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                        {[[`${ready.bytes}`, `bytes per page (${(DIM * 4) / ready.bytes}× smaller)`], [`${Math.round(recallAtK(res, exact) * K_REAL)}/10`, 'this question'],
                            [f3(rescore ? ready.rerank : ready.recall), `mean recall@10, all 28${rescore ? ', re-scored' : ''}`], [`${ready.distinct}`, 'different codes among the pages']].map(([v, l]) => (
                            <div key={l} className="bg-slate-800/40 rounded-lg p-2 border border-slate-700/50">
                                <p className="text-xl font-bold text-pink-200 font-mono">{v}</p>
                                <p className="text-[11px] text-slate-500">{l}</p>
                            </div>
                        ))}
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {[['Exact top 10', exact, (id) => found.has(id)], [rescore ? `PQ top ${RERANK}, re-scored` : 'PQ top 10 (ADC)', res, (id) => truth.has(id)]].map(([title, list, good]) => (
                            <div key={title} className="space-y-1 min-w-0">
                                <p className="text-xs font-semibold text-slate-300">{title}</p>
                                {list.map((r, i) => (
                                    <div key={r.id} className="flex items-center gap-2 text-xs">
                                        <span className="w-4 text-right font-mono text-slate-500">{i + 1}</span>
                                        {good(r.id) ? <Check className="h-3.5 w-3.5 text-emerald-400 flex-shrink-0" /> : <X className="h-3.5 w-3.5 text-rose-400 flex-shrink-0" />}
                                        <span className="text-slate-300 truncate min-w-0">{rag.docs[r.id].title}</span>
                                    </div>
                                ))}
                            </div>
                        ))}
                    </div>
                </>
            )}
        </div>
    );
}

function Explore({ data, prep, cache, state, setState, error, retry }) {
    const sub2 = (key) => (f) => setState(s => ({ ...s, [key]: typeof f === 'function' ? f(s[key]) : f }));
    return (
        <div className="space-y-4">
            <ModeTabs modes={[['2d', '40 points in 2D'], ['real', 'MiniLM pages']]} mode={state.tab} setMode={(m) => setState(s => ({ ...s, tab: m }))} accent="pink" />
            {state.tab === '2d' ? <Explore2D state={state.toy} setState={sub2('toy')} /> : error ? (
                <LoadError what="The MiniLM page vectors" error={error} onRetry={retry} accent="pink" />
            ) : !data || !prep ? <LoadingCard text="Loading MiniLM page vectors and training codebooks…" /> : (
                <ExploreReal rag={data} prep={prep} cache={cache} state={state.real} setState={sub2('real')} />
            )}
        </div>
    );
}

export default function ProductQuantizationPage() {
    const { data, error, retry } = useLoaded(loadRagData);
    const [mode, setMode] = useState('guided');
    const [explore, setExplore] = useState({ tab: '2d', toy: { q: Q2, ksub: KSUB2, k: K2 }, real: { qi: 0, m: M_REAL, ksub: KSUB_REAL, rescore: false, brokenFrom: null } });
    const [quizState, setQuizState] = useState({ current: 0, selected: null, answered: false, score: 0, complete: false });
    const prep = useMemo(() => (data ? prepare(data) : null), [data]);
    const cache = useRef(new Map());
    useEffect(() => {
        if (!prep) return;
        cache.current.set(`${M_REAL}/${KSUB_REAL}`, prep.main);
        cache.current.set(`1/${KSUB_REAL}`, prep.one);
    }, [prep]);
    const stepHistory = useMemo(() => (data && prep ? generateSteps(data, prep) : []), [data, prep]);
    const play = useStepPlayback(stepHistory, 1700);
    const predict = usePredict(stepHistory, play.current, predictFor, play.pause);
    const step = play.step;

    return (
        <div className="min-h-screen bg-slate-950">
            <PageHeader section="RAG and Vector Search" sectionHref="/rag-and-vector-search" title="Product Quantization" accent="pink"
                buildsOn={[['Nearest-Neighbor Search', '/rag-and-vector-search/nearest-neighbor-search'], ['k-means', '/machine-learning/k-means-clustering']]}>
                Cut every vector into slices, replace each slice with the id of its nearest centroid, and store a few bytes instead of hundreds. A query builds one small table, and every distance becomes a handful of lookups.
            </PageHeader>

            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-4 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <ModeTabs modes={[['guided', 'Guided tour', Compass], ['explore', 'Explore', MousePointer2]]} mode={mode}
                            setMode={(m) => { setMode(m); play.setIsPlaying(false); }} accent="pink" />
                        <SourceChip kind="real">MiniLM page vectors · codebooks trained here · every distance computed</SourceChip>
                    </div>

                    {mode === 'explore' ? <Explore data={data} prep={prep} cache={cache} state={explore} setState={setExplore} error={error} retry={retry} /> : error ? (
                        <LoadError what="The MiniLM page vectors" error={error} onRetry={retry} accent="pink" />
                    ) : !data || !step ? (
                        <LoadingCard text="Loading MiniLM page vectors and training codebooks…" />
                    ) : (
                        <>
                            <GuidedPlayer acts={ACTS} steps={stepHistory} play={play} predict={predict} accent="pink" minHeight="min-h-[400px]">
                                <VisualizationPanel step={step} rag={data} prep={prep} cache={cache} />
                            </GuidedPlayer>
                            {predict.prompt && <PredictPrompt predict={predict} accent="pink" />}
                            <ExplanationBox text={step.explanation} predict={predict} accent="pink" />
                            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-6 text-slate-100 text-sm sm:text-base overflow-x-auto">
                                <Tex block>{formulaFor(step, prep)}</Tex>
                            </div>
                        </>
                    )}

                    <InCode title="Product quantization and ADC, in NumPy" code={codeExample} />
                </div>

                <aside className="space-y-4">
                    <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-5">
                        <h2 className="text-sm font-semibold text-white mb-3">Where these settings live</h2>
                        <p className="text-sm text-slate-400 leading-relaxed">
                            FAISS&apos;s <code className="text-pink-300">IndexPQ(d, m, nbits)</code> stores m codes of nbits each (8 bits is 256 centroids per slice), and <code className="text-pink-300">IndexIVFPQ</code> combines it with the inverted file from Nearest-Neighbor Search. Re-scoring a short list with full vectors is <code className="text-pink-300">IndexRefineFlat</code>.
                        </p>
                        <p className="text-xs text-slate-500 mt-3">The codebooks here are trained on the same 202 pages they compress; real systems train on a sample and encode millions more with it.</p>
                    </div>

                    <Misconception claim="PQ compresses the query too, then compares codes with codes.">
                        <p>Only the stored vectors are compressed. The query is compared with every slice&apos;s centroids directly, through the table, so only one side carries quantization error.</p>
                        <p>Compressing the query as well (symmetric distance) measurably hurts: at m = {M_REAL} and {KSUB_REAL} centroids, recall@10 on the 28 questions is {prep ? f3(prep.main.recall) : '0.696'} keeping the query exact and {prep ? f3(prep.main.sdc) : '0.646'} encoding it.</p>
                    </Misconception>

                    <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-5">
                        <h2 className="text-sm font-semibold text-white mb-3">Check yourself</h2>
                        <QuizCard questions={quizQuestions} quizState={quizState} setQuizState={setQuizState} accent="pink" />
                    </div>
                </aside>
            </div>
        </div>
    );
}
