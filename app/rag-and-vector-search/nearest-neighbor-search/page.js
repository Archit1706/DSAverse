"use client";

import React, { useMemo, useState } from 'react';
import {
    Compass, MousePointer2, Target, Network, Grid3x3, Radar, Database, ListChecks, RotateCcw, Crosshair, Check, X,
} from 'lucide-react';
import { loadRagData } from '@/lib/ml/embeddings';
import useLoaded from '@/lib/ml/useLoaded';
import { bruteForce, buildIVF, searchIVF, recallAtK } from '@/lib/ml/vectorIndex';
import { rankedChoices } from '@/lib/ml/predictChoices';
import { createRng } from '@/lib/random';
import ShapeTag from '@/components/ml/ShapeTag';
import SourceChip from '@/components/ml/SourceChip';
import InCode from '@/components/ml/InCode';
import LossChart from '@/components/ml/LossChart';
import Tex from '@/components/math/Tex';
import ParamSlider from '@/components/math/ParamSlider';
import Plane2D, { Point, Polygon, Label, usePlane, MATH_COLORS } from '@/components/math/Plane2D';
import GuidedPlayer, {
    useStepPlayback, ExplanationBox, ModeTabs, Misconception, BreakNote, LoadingCard, LoadError, QuizCard, PageHeader,
} from '@/components/ml/GuidedPlayer';
import { usePredict, PredictPrompt } from '@/components/PredictStep';

/* ── what the page computes ───────────────────────────────
   The 2D acts use 40 seeded points, a real max-heap scan and a real k-means
   inverted file (lib/ml/vectorIndex). The last act builds the same index on
   MiniLM's 202 page vectors and measures recall@10 over the 28 graded
   questions against brute force. */

const K = 5;
const N2 = 40;
const NLIST2 = 6;
const POINT_SEED = 1;
const NLIST_REAL = 16;
const K_REAL = 10;
const PROBES = [1, 2, 3, 6];
const PROBE_SLOTS = [1, 3, 0, 2];
const XR = [0, 10], YR = [0, 6];

const ACTS = [
    { id: 1, label: 'The task', icon: Target },
    { id: 2, label: 'Top-k heap', icon: Network },
    { id: 3, label: 'Cells', icon: Grid3x3 },
    { id: 4, label: 'Probe', icon: Radar },
    { id: 5, label: 'Real vectors', icon: Database },
    { id: 6, label: 'Recap', icon: ListChecks },
];

const f2 = (x) => x.toFixed(2);
const f3 = (x) => x.toFixed(3);
const pt = ([x, y]) => `(${x}, ${y})`;
const euclid = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Seeded points spread over the plane, at least half a unit apart. */
function makePoints(seed, n) {
    const rng = createRng(seed);
    const pts = [];
    for (let guard = 0; pts.length < n && guard < 10000; guard++) {
        const p = [Math.round((0.4 + rng.next() * 9.2) * 10) / 10, Math.round((0.4 + rng.next() * 5.2) * 10) / 10];
        if (pts.every(o => euclid(o, p) >= 0.5)) pts.push(p);
    }
    return pts;
}

const POINTS = makePoints(POINT_SEED, N2);
const IVF2 = buildIVF(POINTS, NLIST2, { seed: 1 });

/* The query and the scan points the tour asks about were chosen offline,
   over a grid of queries: probing one cell must lose most of the true 5
   nearest (here 3, the nearest among them) while three cells find them all,
   and of the eight asked points (four that enter the heap, four that do not,
   none within 0.1 of the root) no cut on scan position, on distance or on
   the root's distance may call more than five right. Without that, "close
   points get in" answers the question without looking at the root. */
const Q2 = [6, 0.5];
const ASK_IDS = [6, 9, 11, 12, 13, 28, 32, 35];

/** Cells ranked by their centroid's distance to q. */
const rankCells = (ivf, q) => ivf.centroids.map((c, id) => ({ id, dist: euclid(c, q) })).sort((a, b) => a.dist - b.dist || a.id - b.id);
const RANKED2 = rankCells(IVF2, Q2);

/* ── Voronoi cells, for drawing the inverted file ── */
const BOX = [[XR[0], YR[0]], [XR[1], YR[0]], [XR[1], YR[1]], [XR[0], YR[1]]];
function clipHalfPlane(poly, a, b, c) {           // keep a·x + b·y ≤ c
    const out = [];
    for (let i = 0; i < poly.length; i++) {
        const P = poly[i], R = poly[(i + 1) % poly.length];
        const fp = a * P[0] + b * P[1] - c, fr = a * R[0] + b * R[1] - c;
        if (fp <= 0) out.push(P);
        if ((fp < 0 && fr > 0) || (fp > 0 && fr < 0)) {
            const t = fp / (fp - fr);
            out.push([P[0] + t * (R[0] - P[0]), P[1] + t * (R[1] - P[1])]);
        }
    }
    return out;
}
/** Cell i is where centroid i is the nearest: ‖x − cᵢ‖² ≤ ‖x − cⱼ‖² ⇔ 2(cⱼ − cᵢ)·x ≤ ‖cⱼ‖² − ‖cᵢ‖². */
function voronoi(centroids) {
    return centroids.map((ci, i) => centroids.reduce((poly, cj, j) => (j === i || !poly.length
        ? poly
        : clipHalfPlane(poly, 2 * (cj[0] - ci[0]), 2 * (cj[1] - ci[1]), cj[0] ** 2 + cj[1] ** 2 - ci[0] ** 2 - ci[1] ** 2)), BOX));
}

/* ── the top-k heap ── */
const farther = (a, b) => a.dist > b.dist || (a.dist === b.dist && a.id > b.id);
function siftUp(h, i) {
    let swaps = 0;
    while (i > 0) {
        const p = (i - 1) >> 1;
        if (!farther(h[i], h[p])) break;
        [h[i], h[p]] = [h[p], h[i]];
        i = p;
        swaps++;
    }
    return swaps;
}
function siftDown(h, i) {
    let swaps = 0;
    for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < h.length && farther(h[l], h[m])) m = l;
        if (r < h.length && farther(h[r], h[m])) m = r;
        if (m === i) return swaps;
        [h[i], h[m]] = [h[m], h[i]];
        i = m;
        swaps++;
    }
}
/** Scan every point once, keeping the k nearest in a max-heap whose root is the farthest of them. */
function heapScan(points, q, k) {
    const heap = [], log = [];
    let rootChecks = 0, swaps = 0;
    points.forEach((p, id) => {
        const item = { id, dist: euclid(p, q) };
        const rootBefore = heap.length === k ? { ...heap[0] } : null;
        let action, moved = 0;
        if (heap.length < k) {
            heap.push(item);
            moved = siftUp(heap, heap.length - 1);
            action = 'push';
        } else {
            rootChecks++;
            if (farther(heap[0], item)) {
                heap[0] = item;
                moved = siftDown(heap, 0);
                action = 'replace';
            } else action = 'skip';
        }
        swaps += moved;
        log.push({ ...item, action, moved, rootBefore, heap: heap.map(x => ({ ...x })) });
    });
    return { log, rootChecks, swaps, result: [...heap].sort((a, b) => a.dist - b.dist || a.id - b.id) };
}
const SCAN = heapScan(POINTS, Q2, K);

/** The scan points the tour stops at, in scan order; the rest are summed up between them. */
const EVENTS = ASK_IDS.map(id => SCAN.log[id]);

/** IVF on the real page vectors: recall@10 and cost for every nprobe, per question. */
function prepare(rag) {
    const vectors = rag.docVectors;
    const ivf = buildIVF(vectors, NLIST_REAL, { seed: 1 });
    const exact = rag.queryVectors.map(q => bruteForce(vectors, q, K_REAL).results);
    const recall = rag.queryVectors.map(() => []);
    const cost = rag.queryVectors.map(() => []);
    let nnOut = 0;
    rag.queryVectors.forEach((q, qi) => {
        for (let np = 1; np <= NLIST_REAL; np++) {
            const r = searchIVF(ivf, vectors, q, K_REAL, np);
            recall[qi].push(recallAtK(r.results, exact[qi]));
            cost[qi].push(r.comparisons);
            if (np === 1 && !r.results.some(x => x.id === exact[qi][0].id)) nnOut++;
        }
    });
    const nq = rag.queryVectors.length;
    const curve = Array.from({ length: NLIST_REAL }, (_, i) => ({
        nprobe: i + 1,
        recall: recall.reduce((a, r) => a + r[i], 0) / nq,
        cost: cost.reduce((a, c) => a + c[i], 0) / nq,
    }));
    const worst = recall.reduce((w, r, qi) => (r[0] < recall[w][0] ? qi : w), 0);
    const firstGood = curve.find(c => c.recall >= 0.9);
    const sizes = ivf.lists.map(l => l.length);
    return { ivf, exact, recall, cost, curve, nnOut, worst, firstGood, sizes };
}

function generateSteps(rag, prep) {
    const steps = [];
    const s = (act, data, explanation) => steps.push({ act, actName: ACTS[act - 1].label, ...data, explanation });
    const exactIds = SCAN.result.map(r => r.id);
    const dims = rag.dims, nDocs = rag.docs.length;

    // Act 1 — the task
    s(1, { kind: 'task' },
        `${N2} points and a query q at ${pt(Q2)}. The task: find the k = ${K} points nearest to q. The exact answer — ringed in green, nearest first #${exactIds.join(', #')} — needs the distance from q to every point: ${N2} distances.`);
    s(1, { kind: 'scale' },
        `Real collections are bigger. This site's ${nDocs} page vectors have ${dims} dimensions, so one exact search is ${nDocs} × ${dims} = ${(nDocs * dims).toLocaleString('en-US')} multiply-adds. Ten million chunks would be ${(1e7 * dims / 1e9).toFixed(2)} billion per question. Everything on this page is about doing less of that.`);

    // Act 2 — the top-k heap
    const fill = SCAN.log[K - 1];
    s(2, { kind: 'scan', scanned: K, heap: fill.heap, candidate: null },
        `Keep the ${K} best so far in a max-heap ordered by distance: every parent is farther than its children, so the root is the farthest of the five — the one to beat. The first ${K} points go straight in; the root is now #${fill.heap[0].id} at ${f2(fill.heap[0].dist)}.`);
    let prev = null;
    const outcome = (e) => (e.action === 'replace'
        ? (e.moved
            ? `#${e.id} entered: it replaced #${e.rootBefore.id} at the root and sank ${plural(e.moved, 'level')}, so the new root is #${e.heap[0].id} at ${f2(e.heap[0].dist)}. `
            : `#${e.id} entered: it replaced #${e.rootBefore.id} at the root and stayed there, being the farthest of the new five, so the new root is #${e.id} at ${f2(e.dist)}. `)
        : `#${e.id} stayed out — one comparison with the root was enough. `);
    const between = (from, to) => {               // points from … to − 1, scanned without a stop
        const n = to - from;
        if (n <= 0) return '';
        const ins = SCAN.log.slice(from, to).filter(e => e.action === 'replace').map(e => `#${e.id}`);
        const span = n === 1 ? `Point #${from}` : `Points #${from}–#${to - 1}`;
        if (!ins.length) return n === 1 ? `${span} was farther than the root: one comparison, then skipped. ` : `${span} were all farther than the root: one comparison each, then skipped. `;
        if (n === 1) return `Point #${from} was closer than the root and entered. `;
        const rest = n - ins.length;
        const named = ins.length === 1 ? ins[0] : `${ins.slice(0, -1).join(', ')} and ${ins[ins.length - 1]}`;
        return `Of ${span.toLowerCase()}, ${named} ${ins.length === 1 ? 'was' : 'were'} closer than the root and entered${rest ? `; the other ${plural(rest, 'point')} ${rest === 1 ? 'was' : 'were'} skipped` : ''}. `;
    };
    EVENTS.forEach(e => {
        const heapBefore = SCAN.log[e.id - 1].heap;
        s(2, { kind: 'scan', scanned: e.id, heap: heapBefore, candidate: e, root: heapBefore[0], ask: true },
            `${prev ? outcome(prev) : ''}${between(prev ? prev.id + 1 : K, e.id)}Next, point #${e.id} at distance ${f2(e.dist)}; the root, #${heapBefore[0].id}, is at ${f2(heapBefore[0].dist)}.`);
        prev = e;
    });
    const entries = SCAN.log.filter(e => e.action === 'replace').length;
    s(2, { kind: 'scan', scanned: N2, heap: SCAN.log[N2 - 1].heap, candidate: null, done: true },
        `${outcome(prev)}${between(prev.id + 1, N2)}Done: ${N2} distances. ${SCAN.rootChecks - entries} points were turned away by a single comparison with the root; ${entries} got in, costing ${SCAN.swaps} swaps in all. The heap holds #${exactIds.join(', #')} — exactly the ${K} nearest, as sorting all ${N2} would give, while never holding more than ${K}.`);

    // Act 3 — cells
    const sizes2 = IVF2.lists.map(l => l.length);
    s(3, { kind: 'cells', ranked: false },
        `An inverted file (IVF) does its work before any query arrives. k-means places ${NLIST2} centroids among the points and files every point under its nearest centroid — the shaded cells. The cells hold ${sizes2.join(', ')} points.`);
    s(3, { kind: 'cells', ranked: true, nextProbe: PROBES[0] },
        `At query time q is first compared with the ${NLIST2} centroids, to rank the cells by how close their centre is — the table. Then only the nprobe nearest cells are scanned. Start with nprobe = ${PROBES[0]}.`);

    // Act 4 — probe
    PROBES.forEach((p, i) => {
        const r = searchIVF(IVF2, POINTS, Q2, K, p);
        const exact = bruteForce(POINTS, Q2, K).results;
        const hits = recallAtK(r.results, exact) * K;
        const inCells = r.probed.reduce((a, c) => a + IVF2.lists[c].length, 0);
        const nn = exact[0].id;
        const nnCell = IVF2.assign[nn];
        const next = PROBES[i + 1] ?? null;
        let note;
        if (p === NLIST2) note = ` With every cell probed the answer is exactly brute force's — after ${r.comparisons} distances, more than the ${N2} of a plain scan. On ${N2} points an index costs more than it saves; it pays off when N is large and nprobe is a small share of nlist.`;
        else if (hits < K) note = ` It finds ${hits} of the true ${K} nearest: ${r.probed.includes(nnCell) ? 'the rest' : `the nearest, #${nn}, lies just across the border in another cell, and so do the others it misses`}.`;
        else note = ` It finds all ${K} of the true nearest${p > 1 && i > 0 ? ', with fewer distances than brute force' : ''}.`;
        s(4, { kind: 'probe', nprobe: p, nextProbe: next, result: r, hits },
            `nprobe = ${p}: ${NLIST2} centroid distances plus the ${inCells} points in ${p === 1 ? 'the nearest cell' : p === NLIST2 ? 'all of the cells' : `the ${p} nearest cells`} — ${r.comparisons} distances in all, against ${N2} for brute force.${note}${next ? ` Next: nprobe = ${next}.` : ''}`);
    });

    // Act 5 — real vectors
    const c1 = prep.curve[0], fg = prep.firstGood;
    s(5, { kind: 'real', part: 'curve' },
        `The same index on MiniLM's ${nDocs} page vectors: k-means with ${NLIST_REAL} cells of ${Math.min(...prep.sizes)} to ${Math.max(...prep.sizes)} pages. Averaged over the 28 questions, recall@10 is ${f3(c1.recall)} with one cell probed${fg ? `, reaches ${f3(fg.recall)} at nprobe = ${fg.nprobe}` : ''}, and is exactly 1 at nprobe = ${NLIST_REAL}, where IVF is brute force plus ${NLIST_REAL} centroid distances.`);
    const wq = rag.queries[prep.worst];
    s(5, { kind: 'real', part: 'misses' },
        `Probing only the nearest cell misses the single nearest page for ${prep.nnOut} of the 28 questions: the closest vector does not always sit in the closest cell. The worst question, "${wq.text}", gets ${Math.round(prep.recall[prep.worst][0] * K_REAL)} of its ${K_REAL} true neighbours from one cell.`);

    // Act 6 — recap
    s(6, { kind: 'recap' },
        'Brute force with a top-k heap is exact and needs only k items of memory: one comparison with the root rejects most vectors. An inverted file trades exactness for speed: rank the cells, scan the nprobe nearest, and accept that a neighbour across a border can be missed. Raise nprobe until recall is good enough — measured, not assumed. Next: a graph index that walks to the answer.');
    return steps;
}

function predictFor(step, next) {
    if (!next) return null;
    if (step.kind === 'scan' && step.ask) {
        const e = step.candidate, root = step.root;
        const enters = e.action === 'replace';
        return {
            question: `Does point #${e.id}, at distance ${f2(e.dist)}, enter the heap?`,
            options: ['Yes, it replaces the root', 'No, it is skipped'],
            correct: enters ? 0 : 1,
            because: `${f2(e.dist)} ${enters ? '<' : '>'} ${f2(root.dist)}, the root's distance. Only a point closer than the farthest of the ${K} best can join them, so one comparison with the root decides.`,
        };
    }
    if ((step.kind === 'cells' || step.kind === 'probe') && step.nextProbe && next.kind === 'probe' && next.nprobe === step.nextProbe) {
        const p = step.nextProbe;
        const cells = RANKED2.slice(0, p).map(c => c.id);
        const sizes = cells.map(c => IVF2.lists[c].length);
        const inCells = sizes.reduce((a, x) => a + x, 0);
        const total = NLIST2 + inCells;
        const slips = [inCells, NLIST2 + sizes[0], N2, total + NLIST2, NLIST2 + p * Math.round(N2 / NLIST2)];
        const { options, correct } = rankedChoices(total, slips, { slot: PROBE_SLOTS[PROBES.indexOf(p)], step: 1 });
        return {
            question: `How many distances does nprobe = ${p} compute in all?`,
            options,
            correct,
            because: `${NLIST2} centroid distances to rank the cells, then one per point in ${p === 1 ? 'the nearest cell' : p === NLIST2 ? 'all of the cells' : `the ${p} nearest cells`}: ${NLIST2} + ${sizes.join(' + ')} = ${total}.`,
        };
    }
    return null;
}

function formulaFor(step, prep) {
    if (!step) return '';
    if (step.kind === 'task') {
        const nn = SCAN.result[0], p = POINTS[nn.id];
        return String.raw`d(q, x_{${nn.id}}) = \sqrt{(${Q2[0]} - ${p[0]})^2 + (${Q2[1]} - ${p[1]})^2} = ${f2(nn.dist)} \quad \text{(the nearest)}`;
    }
    if (step.kind === 'scale') return String.raw`N \times d = 202 \times 384 = 77{,}568 \text{ multiply-adds per query}`;
    if (step.kind === 'scan') {
        if (step.done) return String.raw`\text{heap: } O(N \log k) = ${N2} \log_2 ${K} \approx ${Math.round(N2 * Math.log2(K))} \quad \text{vs sort: } O(N \log N) = ${N2} \log_2 ${N2} \approx ${Math.round(N2 * Math.log2(N2))}`;
        if (!step.candidate) return String.raw`d(\text{parent}) \ge d(\text{child}) \;\Rightarrow\; \text{root} = \max_{x \in \text{heap}} d(q, x) = ${f2(step.heap[0].dist)}`;
        const e = step.candidate, p = POINTS[e.id];
        const rel = step.ask ? String.raw`\;?\;` : e.action === 'replace' ? '<' : '>';
        return String.raw`d(q, x_{${e.id}}) = \sqrt{(${Q2[0]} - ${p[0]})^2 + (${Q2[1]} - ${p[1]})^2} = ${f2(e.dist)} \;${rel}\; d_\text{root} = ${f2(step.root.dist)}`;
    }
    if (step.kind === 'cells') {
        return step.ranked
            ? String.raw`\text{cost} = n_\text{list} + \sum_{c \,\in\, \text{probed}} |L_c| = ${NLIST2} + \ldots`
            : String.raw`\text{cell}(x) = \arg\min_j \lVert x - c_j \rVert, \qquad |L_1|, \ldots, |L_{${NLIST2}}| = ${IVF2.lists.map(l => l.length).join(', ')}`;
    }
    if (step.kind === 'probe') {
        const sizes = step.result.probed.map(c => IVF2.lists[c].length);
        return String.raw`\text{cost} = n_\text{list} + \sum_{c \,\in\, \text{probed}} |L_c| = ${NLIST2} + ${sizes.join(' + ')} = ${step.result.comparisons}, \qquad \text{recall@}${K} = \tfrac{${step.hits}}{${K}}`;
    }
    if (step.kind === 'real') {
        const c = prep.curve[0];
        return String.raw`\text{recall@}10 = \frac{|\,\text{IVF top 10} \cap \text{exact top 10}\,|}{10}, \qquad \overline{\text{recall}}_{n_\text{probe} = 1} = ${f3(c.recall)}, \quad \overline{\text{cost}} = ${c.cost.toFixed(1)}`;
    }
    return String.raw`\text{cost} \approx n_\text{list} + \frac{n_\text{probe}}{n_\text{list}}\, N \;\ll\; N \quad \text{when } n_\text{probe} \ll n_\text{list}`;
}

const quizQuestions = [
    {
        question: 'A top-k heap scans a million vectors for k = 10. What is each new vector compared with first?',
        options: [
            'Every vector in the heap, from the nearest one down',
            'The root: the farthest of the 10 best so far',
            'The nearest vector that has been found so far in the scan',
            'The previous vector in the scan',
        ],
        correct: 1,
        explanation: 'The max-heap keeps the farthest of the k best at the root. A new vector closer than the root replaces it and sinks to its place in O(log k) swaps; anything else is rejected after that single comparison.',
    },
    {
        question: 'An IVF index has nlist = 1,000 cells of about 1,000 vectors each. With nprobe = 10, roughly how many distances does one query compute?',
        options: ['11,000', '1,010', '10,000', '1,000,000'],
        correct: 0,
        explanation: '1,000 centroid distances to rank the cells, then 10 cells × 1,000 vectors = 10,000: about 11,000 in all, against a million for brute force.',
    },
    {
        question: 'When does an IVF search return exactly the brute-force result?',
        options: [
            'When the query is one of the stored vectors',
            'When nlist is larger than k',
            'When nprobe = nlist, so every cell is scanned',
            'Never; IVF is always approximate',
        ],
        correct: 2,
        explanation: 'Probing every cell scans every vector, so the top k is exact — plus nlist extra centroid distances. Any smaller nprobe can miss a neighbour that sits just across a cell border.',
    },
];

const codeExample = `import heapq
import numpy as np

def top_k(vectors, q, k):
    heap = []                                    # (-distance, id): heap[0] is the farthest kept
    for i, v in enumerate(vectors):
        d = float(np.sum((v - q) ** 2))
        if len(heap) < k:
            heapq.heappush(heap, (-d, i))
        elif d < -heap[0][0]:                    # closer than the worst of the k best
            heapq.heapreplace(heap, (-d, i))
    return [i for _, i in sorted(heap, reverse=True)]

rng = np.random.default_rng(0)
X, q = rng.random((1000, 8)), rng.random(8)
exact = top_k(X, q, 10)
print(exact == list(np.argsort(((X - q) ** 2).sum(1))[:10]))   # True

cent = X[rng.choice(1000, 16, replace=False)]                 # 16 cells (k-means would refine them)
cell = ((X[:, None] - cent) ** 2).sum(2).argmin(1)
order = ((cent - q) ** 2).sum(1).argsort()
for nprobe in (1, 4, 16):
    ids = np.flatnonzero(np.isin(cell, order[:nprobe]))
    found = [ids[i] for i in top_k(X[ids], q, 10)]
    print(nprobe, len(set(found) & set(exact)) / 10, 16 + len(ids))
# 1 0.3 100
# 4 1.0 412
# 16 1.0 1016`;

/* ── scenes ─────────────────────────────────────────────── */

const CELL_COLORS = ['#38bdf8', '#a78bfa', '#fbbf24', '#f87171', '#2dd4bf', '#fb923c', '#60a5fa', '#a3e635', '#c4b5fd', '#94a3b8'];
const Q_COLOR = MATH_COLORS.result;
const EXACT_COLOR = '#4ade80';

function Ring({ at, r = 9, color, width = 2 }) {
    const { toScreen } = usePlane();
    const [x, y] = toScreen(at);
    return <circle cx={x} cy={y} r={r} fill="none" stroke={color} strokeWidth={width} />;
}

/** The disc around q out to the root's distance: a point enters the heap only if it falls inside. */
function Ball({ at, radius, color }) {
    const { toScreen } = usePlane();
    const [x, y] = toScreen(at);
    const [x2] = toScreen([at[0] + radius, at[1]]);
    return <circle cx={x} cy={y} r={Math.round(Math.abs(x2 - x) * 100) / 100} fill={color} fillOpacity={0.07} stroke={color} strokeDasharray="5 4" strokeWidth={1.5} />;
}

function Scatter({ q, ivf = null, probed = null, styleOf, rings = [], ball = null, labelIds = [], onDragQ, ariaLabel }) {
    const cells = useMemo(() => (ivf ? voronoi(ivf.centroids) : null), [ivf]);
    return (
        <Plane2D xRange={XR} yRange={YR} grid={1} axes={false} tickLabels={false} ariaLabel={ariaLabel}>
            {cells && cells.map((poly, i) => (
                <Polygon key={`c${i}`} points={poly} fill={CELL_COLORS[i % CELL_COLORS.length]}
                    fillOpacity={probed ? (probed.has(i) ? 0.22 : 0.04) : 0.12} strokeWidth={1} />
            ))}
            {ball !== null && <Ball at={q} radius={ball} color={Q_COLOR} />}
            {ivf && ivf.centroids.map((c, i) => (
                <g key={`x${i}`}>
                    <Point at={c} r={3} color={CELL_COLORS[i % CELL_COLORS.length]} />
                    <Label at={c} color={CELL_COLORS[i % CELL_COLORS.length]} dx={6} dy={-6} size={11} weight={700}>{`C${i + 1}`}</Label>
                </g>
            ))}
            {rings.map(({ ids, color, r }) => ids.map(id => <Ring key={`r${color}${id}`} at={POINTS[id]} color={color} r={r} />))}
            {POINTS.map((p, id) => {
                const { color, r } = styleOf(id);
                return <Point key={id} at={p} r={r} color={color} />;
            })}
            {labelIds.map(id => <Label key={`l${id}`} at={POINTS[id]} dx={7} dy={13} size={10} color="#cbd5e1">{`#${id}`}</Label>)}
            <Point at={q} r={7} color={Q_COLOR} onDrag={onDragQ} snap={0.1} ariaLabel="Query q" />
            <Label at={q} dx={9} dy={-9} color={Q_COLOR} weight={700}>q</Label>
        </Plane2D>
    );
}

/** The heap as a binary tree; array index i sits under (i − 1) / 2. */
function HeapTree({ heap }) {
    const W = 300;
    const pos = (i) => {
        const lvl = Math.floor(Math.log2(i + 1));
        const n = 2 ** lvl;
        return [Math.round(((i - (n - 1)) + 0.5) * W / n), 28 + lvl * 58];
    };
    return (
        <svg viewBox={`0 0 ${W} 170`} width="100%" className="block max-w-[320px] mx-auto" role="img" aria-label="Top-k max-heap">
            {heap.map((_, i) => {
                if (i === 0) return null;
                const [x1, y1] = pos((i - 1) >> 1), [x2, y2] = pos(i);
                return <line key={`e${i}`} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#475569" strokeWidth="1.5" />;
            })}
            {heap.map((h, i) => {
                const [x, y] = pos(i);
                return (
                    <g key={`n${i}`}>
                        <circle cx={x} cy={y} r="21" fill={i === 0 ? '#831843' : '#1e293b'} stroke={i === 0 ? '#f472b6' : '#475569'} strokeWidth="1.5" />
                        <text x={x} y={y - 2} textAnchor="middle" fontSize="11" fill="#f1f5f9" fontWeight="600">#{h.id}</text>
                        <text x={x} y={y + 11} textAnchor="middle" fontSize="9" fill="#cbd5e1">{h.dist.toFixed(2)}</text>
                    </g>
                );
            })}
        </svg>
    );
}

function CentroidTable({ ivf, q, probed, limit }) {
    const ranked = rankCells(ivf, q);
    return (
        <table className="w-full text-xs">
            <thead>
                <tr className="text-slate-500 text-left border-b border-slate-700/50">
                    <th className="py-1 pr-2 font-medium">Rank</th>
                    <th className="py-1 pr-2 font-medium">Cell</th>
                    <th className="py-1 pr-2 font-medium text-right">‖q − c‖</th>
                    <th className="py-1 font-medium text-right">Points</th>
                </tr>
            </thead>
            <tbody>
                {ranked.slice(0, limit ?? ranked.length).map((c, r) => (
                    <tr key={c.id} className={`border-b border-slate-800/80 ${probed && probed.has(c.id) ? 'text-pink-200' : 'text-slate-300'}`}>
                        <td className="py-1 pr-2 font-mono">{r + 1}</td>
                        <td className="py-1 pr-2"><span className="inline-block w-2.5 h-2.5 rounded-sm mr-1.5 align-middle" style={{ background: CELL_COLORS[c.id % CELL_COLORS.length] }} />C{c.id + 1}</td>
                        <td className="py-1 pr-2 font-mono text-right">{f2(c.dist)}</td>
                        <td className="py-1 font-mono text-right">{ivf.lists[c.id].length}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
}

/** Candidate amber, kept or returned pink, already scanned and rejected dark, the rest light. */
const pointStyle = (id, { heap = null, candidate = null, scanned = 0, found = null } = {}) => {
    if (candidate !== null && id === candidate) return { color: MATH_COLORS.a, r: 6 };
    if ((heap && heap.has(id)) || (found && found.has(id))) return { color: Q_COLOR, r: 5 };
    if (id < scanned) return { color: '#64748b', r: 3.5 };
    return { color: '#cbd5e1', r: 4 };
};

function ScanScene({ step }) {
    const heapIds = new Set(step.heap.map(h => h.id));
    const cand = step.candidate ? step.candidate.id : null;
    const labelIds = [...heapIds, ...(cand !== null ? [cand] : [])];
    return (
        <div className="grid grid-cols-1 xl:grid-cols-5 gap-4 items-center w-full">
            <div className="xl:col-span-3">
                <Scatter q={Q2} styleOf={(id) => pointStyle(id, { heap: heapIds, candidate: cand, scanned: step.scanned })}
                    ball={step.heap.length === K ? step.heap[0].dist : null} labelIds={labelIds}
                    rings={step.done ? [{ ids: SCAN.result.map(r => r.id), color: EXACT_COLOR, r: 9 }] : []} ariaLabel="Heap scan over 40 points" />
            </div>
            <div className="xl:col-span-2 space-y-2">
                <HeapTree heap={step.heap} />
                <p className="text-xs text-center text-slate-400">scanned {Math.min(step.scanned, N2)} of {N2} · root = the {K}th nearest so far · dashed disc: its distance</p>
                {step.candidate && (
                    <p className="text-sm text-center font-mono">
                        <span className="text-amber-300">#{step.candidate.id}: {f2(step.candidate.dist)}</span>
                        <span className="text-slate-500"> vs root </span>
                        <span className="text-pink-300">#{step.root.id}: {f2(step.root.dist)}</span>
                    </p>
                )}
            </div>
        </div>
    );
}

function IvfScene({ step }) {
    const probed = step.kind === 'probe' ? new Set(step.result.probed) : null;
    const found = step.kind === 'probe' ? new Set(step.result.results.map(r => r.id)) : null;
    const exact = SCAN.result.map(r => r.id);
    return (
        <div className="grid grid-cols-1 xl:grid-cols-5 gap-4 items-start w-full">
            <div className="xl:col-span-3">
                <Scatter q={Q2} ivf={IVF2} probed={probed} styleOf={(id) => pointStyle(id, { found })}
                    rings={step.kind === 'probe' ? [{ ids: exact, color: EXACT_COLOR, r: 9 }] : []} ariaLabel="Inverted file cells" />
            </div>
            <div className="xl:col-span-2 space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <ShapeTag names={['cells', 'd']} shape={[NLIST2, 2]} />
                    <span>centroids</span>
                </div>
                {step.ranked || step.kind === 'probe' ? <CentroidTable ivf={IVF2} q={Q2} probed={probed} /> : (
                    <p className="text-sm text-slate-400">Each shaded region holds the points nearer to its centroid C than to any other.</p>
                )}
                {step.kind === 'probe' && (
                    <div className="grid grid-cols-2 gap-2 text-center">
                        <div className="bg-slate-800/40 rounded-lg p-2 border border-slate-700/50">
                            <p className="text-xl font-bold text-pink-200 font-mono">{step.result.comparisons}</p>
                            <p className="text-[11px] text-slate-500">distances (brute force {N2})</p>
                        </div>
                        <div className="bg-slate-800/40 rounded-lg p-2 border border-slate-700/50">
                            <p className="text-xl font-bold text-pink-200 font-mono">{step.hits}/{K}</p>
                            <p className="text-[11px] text-slate-500">true nearest found</p>
                        </div>
                    </div>
                )}
                {step.kind === 'probe' && (
                    <p className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="inline-flex items-center gap-1"><span className="inline-block w-3 h-3 rounded-full border-2" style={{ borderColor: EXACT_COLOR }} />true {K} nearest</span>
                        <span className="inline-flex items-center gap-1"><span className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: Q_COLOR }} />what IVF returned</span>
                    </p>
                )}
            </div>
        </div>
    );
}

function RealCharts({ prep, part }) {
    const box = (on) => `rounded-xl border p-3 ${on ? 'border-pink-500/40 bg-pink-500/5' : 'border-slate-700/50 bg-slate-800/30'}`;
    return (
        <div className="space-y-3 w-full">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                <ShapeTag names={['pages', 'd']} shape={[202, 384]} />
                <ShapeTag names={['cells', 'd']} shape={[NLIST_REAL, 384]} />
                <span>MiniLM page vectors · 28 graded questions · k = {K_REAL}</span>
            </div>
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                <div className={box(part === 'curve')}>
                    <p className="text-xs text-slate-400 mb-2">Mean recall@10 against nprobe</p>
                    <LossChart series={[{ name: 'recall@10', color: '#f472b6', points: prep.curve.map(c => ({ x: c.nprobe, y: c.recall })) }]}
                        yMin={0} yMax={1} xLabel="nprobe" format={f3} ariaLabel="Recall at 10 against nprobe" />
                </div>
                <div className={box(part === 'curve')}>
                    <p className="text-xs text-slate-400 mb-2">Mean distances per query (brute force: 202)</p>
                    <LossChart series={[{ name: 'distances', color: '#38bdf8', points: prep.curve.map(c => ({ x: c.nprobe, y: c.cost })) }]}
                        yMin={0} xLabel="nprobe" format={v => v.toFixed(1)} ariaLabel="Distances per query against nprobe" />
                </div>
            </div>
            {part === 'misses' && (
                <div className="grid grid-cols-2 gap-3 text-center">
                    <div className="bg-slate-800/40 rounded-xl p-3 border border-pink-500/30">
                        <p className="text-2xl font-bold text-pink-200">{prep.nnOut}<span className="text-sm text-slate-500">/28</span></p>
                        <p className="text-xs text-slate-500">questions whose nearest page is outside the nearest cell</p>
                    </div>
                    <div className="bg-slate-800/40 rounded-xl p-3 border border-pink-500/30">
                        <p className="text-2xl font-bold text-pink-200">{Math.round(prep.recall[prep.worst][0] * K_REAL)}<span className="text-sm text-slate-500">/{K_REAL}</span></p>
                        <p className="text-xs text-slate-500">worst question&apos;s neighbours found with nprobe = 1</p>
                    </div>
                </div>
            )}
        </div>
    );
}

function TaskScene({ step, rag }) {
    if (step.kind === 'scale') {
        return (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-center w-full">
                {[
                    [`${N2} × 2`, 'this toy: 40 points, 2 dimensions', '80'],
                    [`${rag.docs.length} × ${rag.dims}`, 'this site\'s pages, MiniLM', (rag.docs.length * rag.dims).toLocaleString('en-US')],
                    ['10⁷ × 384', 'a large document store', '3.84 × 10⁹'],
                ].map(([shape, label, ops]) => (
                    <div key={label} className="bg-slate-800/40 rounded-xl p-4 border border-slate-700/50">
                        <p className="font-mono text-sm text-slate-300">[{shape}]</p>
                        <p className="text-2xl font-bold text-pink-200 font-mono mt-1">{ops}</p>
                        <p className="text-xs text-slate-500 mt-1">multiply-adds per exact query · {label}</p>
                    </div>
                ))}
            </div>
        );
    }
    return (
        <div className="space-y-2 w-full">
            <Scatter q={Q2} styleOf={(id) => pointStyle(id)} rings={[{ ids: SCAN.result.map(r => r.id), color: EXACT_COLOR, r: 9 }]}
                labelIds={SCAN.result.map(r => r.id)} ariaLabel="40 points and a query" />
            <p className="text-xs text-center text-slate-500">green rings: the exact {K} nearest to q</p>
        </div>
    );
}

function Recap() {
    const cards = [
        ['Top-k heap', `A max-heap of the k best so far. One comparison with the root rejects most vectors; an entry costs O(log k). Exact, memory k.`],
        ['Inverted file', 'k-means cells built ahead of time. Rank nlist centroids, scan nprobe cells: cost ≈ nlist + (nprobe / nlist) · N.'],
        ['Recall is the price', 'A neighbour across a cell border is missed unless its cell is probed. nprobe = nlist gives back brute force exactly.'],
        ['Measure it', 'On MiniLM\'s 202 pages, one cell of 16 gives recall@10 under 0.5; five give over 0.9. Your data sets the curve.'],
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

function VisualizationPanel({ step, rag, prep }) {
    if (!step) return null;
    if (step.kind === 'task' || step.kind === 'scale') return <TaskScene step={step} rag={rag} />;
    if (step.kind === 'scan') return <ScanScene step={step} />;
    if (step.kind === 'cells' || step.kind === 'probe') return <IvfScene step={step} />;
    if (step.kind === 'real') return <RealCharts prep={prep} part={step.part} />;
    return <Recap />;
}

/* ── explore ────────────────────────────────────────────── */

function Explore2D({ state, setState }) {
    const [broken, setBroken] = useState(null);   // the query and nprobe before "Probe 1 cell at a border"
    const { q, k, nlist, nprobe } = state;
    const ivf = useMemo(() => buildIVF(POINTS, nlist, { seed: 1 }), [nlist]);
    const exact = useMemo(() => bruteForce(POINTS, q, k).results, [q, k]);
    const res = useMemo(() => searchIVF(ivf, POINTS, q, k, nprobe), [ivf, q, k, nprobe]);
    const recall = recallAtK(res.results, exact);
    const set = (patch) => setState(s => {
        const n = { ...s, ...patch };
        return { ...n, nprobe: Math.min(n.nprobe, n.nlist) };
    });
    const breakIt = () => { setBroken({ q, nprobe, nlist }); set({ q: Q2, nprobe: 1, nlist: NLIST2 }); };
    const repair = () => { if (broken) set(broken); setBroken(null); };
    const found = new Set(res.results.map(r => r.id));
    const missed = exact.filter(r => !found.has(r.id));

    return (
        <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-400">Drag q (or focus it and use the arrow keys). Green rings: exact top {k}. Pink: what IVF returns.</p>
                {broken ? (
                    <button onClick={repair} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700">
                        <RotateCcw className="h-4 w-4" />Repair
                    </button>
                ) : (
                    <button onClick={breakIt} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-200 border border-amber-500/30 hover:bg-amber-500/25">
                        <Crosshair className="h-4 w-4" />Probe 1 cell at a border
                    </button>
                )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-5 gap-4 items-start">
                <div className="md:col-span-3">
                    <Scatter q={q} ivf={ivf} probed={new Set(res.probed)} styleOf={(id) => pointStyle(id, { found })}
                        rings={[{ ids: exact.map(r => r.id), color: EXACT_COLOR, r: 9 }]} onDragQ={(p) => set({ q: [Math.max(0, Math.min(10, p[0])), Math.max(0, Math.min(6, p[1]))] })}
                        ariaLabel="Explore: drag the query" />
                    <p className="text-xs text-center font-mono text-slate-400 mt-1">q = {pt(q.map(x => Math.round(x * 10) / 10))}</p>
                </div>
                <div className="md:col-span-2 space-y-3">
                    <ParamSlider label="k" value={k} onChange={(v) => set({ k: v })} min={1} max={8} accent="pink" />
                    <ParamSlider label="nlist (cells)" value={nlist} onChange={(v) => set({ nlist: v })} min={2} max={10} accent="pink" />
                    <ParamSlider label="nprobe" value={nprobe} onChange={(v) => set({ nprobe: v })} min={1} max={nlist} accent="pink" />
                    <div className="grid grid-cols-2 gap-2 text-center">
                        <div className="bg-slate-800/40 rounded-lg p-2 border border-slate-700/50">
                            <p className="text-xl font-bold text-pink-200 font-mono">{res.comparisons}</p>
                            <p className="text-[11px] text-slate-500">distances (brute force {N2})</p>
                        </div>
                        <div className="bg-slate-800/40 rounded-lg p-2 border border-slate-700/50">
                            <p className="text-xl font-bold text-pink-200 font-mono">{Math.round(recall * k)}/{k}</p>
                            <p className="text-[11px] text-slate-500">recall@{k} = {f2(recall)}</p>
                        </div>
                    </div>
                    <CentroidTable ivf={ivf} q={q} probed={new Set(res.probed)} limit={Math.min(nlist, 6)} />
                </div>
            </div>
            <div className="text-slate-100 text-sm overflow-x-auto">
                <Tex block>{String.raw`\text{cost} = ${nlist} + ${res.probed.map(c => ivf.lists[c].length).join(' + ')} = ${res.comparisons}, \qquad \text{recall@}${k} = \tfrac{${Math.round(recall * k)}}{${k}}`}</Tex>
            </div>
            {broken && (
                <BreakNote>
                    q sits at {pt(Q2)}, near a cell border, and only its nearest cell is scanned. IVF returns {Math.round(recall * k)} of the true {k} nearest{missed.length ? `; it misses #${missed.map(r => r.id).join(', #')}, filed under a neighbouring centroid` : ''}. Raise nprobe to 2 and they come back.
                </BreakNote>
            )}
        </div>
    );
}

function ExploreReal({ rag, prep, state, setState }) {
    const { qi, nprobe } = state;
    const q = rag.queryVectors[qi];
    const exact = prep.exact[qi];
    const res = useMemo(() => searchIVF(prep.ivf, rag.docVectors, q, K_REAL, nprobe), [prep, rag, q, nprobe]);
    const found = new Set(res.results.map(r => r.id));
    const truth = new Set(exact.map(r => r.id));
    const recall = recallAtK(res.results, exact);
    return (
        <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                <ShapeTag names={['pages', 'd']} shape={[rag.docs.length, rag.dims]} />
                <ShapeTag names={['cells', 'd']} shape={[NLIST_REAL, rag.dims]} />
                <span>cells of {Math.min(...prep.sizes)}–{Math.max(...prep.sizes)} pages</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <label className="text-xs text-slate-400" htmlFor="nn-query">Question</label>
                <select id="nn-query" value={qi} onChange={e => setState(s => ({ ...s, qi: Number(e.target.value) }))}
                    className="min-w-0 max-w-full flex-1 bg-slate-800 border border-slate-700 rounded px-2 py-1.5 text-xs text-slate-100">
                    {rag.queries.map((x, i) => <option key={x.id} value={i}>{x.text}</option>)}
                </select>
            </div>
            <ParamSlider label="nprobe" value={nprobe} onChange={(v) => setState(s => ({ ...s, nprobe: v }))} min={1} max={NLIST_REAL} accent="pink" />
            <div className="grid grid-cols-2 gap-2 text-center">
                <div className="bg-slate-800/40 rounded-lg p-2 border border-slate-700/50">
                    <p className="text-xl font-bold text-pink-200 font-mono">{res.comparisons}</p>
                    <p className="text-[11px] text-slate-500">distances (brute force {rag.docs.length})</p>
                </div>
                <div className="bg-slate-800/40 rounded-lg p-2 border border-slate-700/50">
                    <p className="text-xl font-bold text-pink-200 font-mono">{Math.round(recall * K_REAL)}/{K_REAL}</p>
                    <p className="text-[11px] text-slate-500">recall@10 = {f2(recall)}</p>
                </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {[['Exact top 10 (brute force)', exact, (id) => found.has(id)],
                    [res.results.length < K_REAL ? `IVF: only ${res.results.length} pages in the probed cells` : 'IVF top 10', res.results, (id) => truth.has(id)]].map(([title, list, good]) => (
                    <div key={title} className="space-y-1">
                        <p className="text-xs font-semibold text-slate-300">{title}</p>
                        {list.map((r, i) => (
                            <div key={r.id} className="flex items-center gap-2 text-xs">
                                <span className="w-4 text-right font-mono text-slate-500">{i + 1}</span>
                                {good(r.id) ? <Check className="h-3.5 w-3.5 text-emerald-400 flex-shrink-0" /> : <X className="h-3.5 w-3.5 text-rose-400 flex-shrink-0" />}
                                <span className="text-slate-300 truncate min-w-0">{rag.docs[r.id].title}</span>
                                <span className="ml-auto font-mono text-slate-500 flex-shrink-0">C{prep.ivf.assign[r.id] + 1}</span>
                            </div>
                        ))}
                    </div>
                ))}
            </div>
            <p className="text-xs text-slate-500">A tick on the left: IVF found it too. A cross on the right: IVF returned a page outside the true top 10. C is the cell a page is filed under.</p>
        </div>
    );
}

function Explore({ data, prep, state, setState, error, retry }) {
    const tab = state.tab;
    return (
        <div className="space-y-4">
            <ModeTabs modes={[['2d', '40 points in 2D'], ['real', 'MiniLM pages']]} mode={tab} setMode={(m) => setState(s => ({ ...s, tab: m }))} accent="pink" />
            {tab === '2d' ? <Explore2D state={state.toy} setState={(f) => setState(s => ({ ...s, toy: typeof f === 'function' ? f(s.toy) : f }))} /> : error ? (
                <LoadError what="The MiniLM page vectors" error={error} onRetry={retry} accent="pink" />
            ) : !data || !prep ? <LoadingCard text="Loading MiniLM page vectors (200 KB)…" /> : (
                <ExploreReal rag={data} prep={prep} state={state.real} setState={(f) => setState(s => ({ ...s, real: typeof f === 'function' ? f(s.real) : f }))} />
            )}
        </div>
    );
}

export default function NearestNeighborSearchPage() {
    const { data, error, retry } = useLoaded(loadRagData);
    const [mode, setMode] = useState('guided');
    const [explore, setExplore] = useState({ tab: '2d', toy: { q: [6.2, 3.1], k: K, nlist: NLIST2, nprobe: 2 }, real: { qi: 9, nprobe: 1 } });
    const [quizState, setQuizState] = useState({ current: 0, selected: null, answered: false, score: 0, complete: false });
    const prep = useMemo(() => (data ? prepare(data) : null), [data]);
    const stepHistory = useMemo(() => (data && prep ? generateSteps(data, prep) : []), [data, prep]);
    const play = useStepPlayback(stepHistory, 1700);
    const predict = usePredict(stepHistory, play.current, predictFor, play.pause);
    const step = play.step;

    return (
        <div className="min-h-screen bg-slate-950">
            <PageHeader section="RAG and Vector Search" sectionHref="/rag-and-vector-search" title="Nearest-Neighbor Search" accent="pink"
                buildsOn={[['Heaps', '/heap-like-data-structures/heaps'], ['Similarity Metrics', '/rag-and-vector-search/similarity-metrics']]}>
                Finding the closest vectors to a query: scan them all with a top-k heap, or file them into k-means cells first and search only the nearest few. Watch what each costs and what the shortcut misses.
            </PageHeader>

            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-4 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <ModeTabs modes={[['guided', 'Guided tour', Compass], ['explore', 'Explore', MousePointer2]]} mode={mode}
                            setMode={(m) => { setMode(m); play.setIsPlaying(false); }} accent="pink" />
                        <SourceChip kind="real">MiniLM page vectors · seeded 2D points · every search computed</SourceChip>
                    </div>

                    {mode === 'explore' ? <Explore data={data} prep={prep} state={explore} setState={setExplore} error={error} retry={retry} /> : error ? (
                        <LoadError what="The MiniLM page vectors" error={error} onRetry={retry} accent="pink" />
                    ) : !data || !step ? (
                        <LoadingCard text="Loading MiniLM page vectors (200 KB)…" />
                    ) : (
                        <>
                            <GuidedPlayer acts={ACTS} steps={stepHistory} play={play} predict={predict} accent="pink" minHeight="min-h-[400px]">
                                <VisualizationPanel step={step} rag={data} prep={prep} />
                            </GuidedPlayer>
                            {predict.prompt && <PredictPrompt predict={predict} accent="pink" />}
                            <ExplanationBox text={step.explanation} predict={predict} accent="pink" />
                            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-6 text-slate-100 text-sm sm:text-base overflow-x-auto">
                                <Tex block>{formulaFor(step, prep)}</Tex>
                            </div>
                        </>
                    )}

                    <InCode title="A top-k heap and an inverted-file probe, in NumPy" code={codeExample} />
                </div>

                <aside className="space-y-4">
                    <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-5">
                        <h2 className="text-sm font-semibold text-white mb-3">Where these settings live</h2>
                        <p className="text-sm text-slate-400 leading-relaxed">
                            FAISS&apos;s <code className="text-pink-300">IndexIVFFlat</code> takes nlist when it is built and nprobe at search time; pgvector&apos;s ivfflat index calls them <code className="text-pink-300">lists</code> and <code className="text-pink-300">ivfflat.probes</code>. A flat (brute-force) index is the baseline every approximate one is measured against.
                        </p>
                        <p className="text-xs text-slate-500 mt-3">With millions of vectors the centroid comparisons are a rounding error, and nprobe of a few percent of nlist is common. Check recall on your own queries before trusting a setting.</p>
                    </div>

                    <Misconception claim="The nearest neighbour is always in the cell whose centroid is nearest the query.">
                        <p>Cells are drawn around centroids, not around queries. On MiniLM&apos;s pages with {NLIST_REAL} cells, the single nearest page lies outside the nearest cell for {prep ? prep.nnOut : 5} of the 28 questions, and probing one cell finds {prep ? f3(prep.curve[0].recall) : '0.457'} of the true top 10 on average.</p>
                        <p>In the 2D example, q at {pt(Q2)} sits by a border: one cell gives {Math.round(recallAtK(searchIVF(IVF2, POINTS, Q2, K, 1).results, SCAN.result) * K)} of its {K} nearest.</p>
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
