"use client";

import React, { useEffect, useMemo, useState } from 'react';
import {
    Compass, MousePointer2, Share2, Layers, ArrowDownToLine, Gauge, Database, ListChecks, RotateCcw, Unplug, Check, X,
} from 'lucide-react';
import { loadRagData } from '@/lib/ml/embeddings';
import useLoaded from '@/lib/ml/useLoaded';
import { bruteForce, buildHNSW, searchHNSW, recallAtK } from '@/lib/ml/vectorIndex';
import { createRng } from '@/lib/random';
import ShapeTag from '@/components/ml/ShapeTag';
import SourceChip from '@/components/ml/SourceChip';
import InCode from '@/components/ml/InCode';
import LossChart from '@/components/ml/LossChart';
import Tex from '@/components/math/Tex';
import ParamSlider from '@/components/math/ParamSlider';
import Plane2D, { Point, Segment, Label, usePlane, MATH_COLORS } from '@/components/math/Plane2D';
import GuidedPlayer, {
    useStepPlayback, ExplanationBox, ModeTabs, Misconception, BreakNote, LoadingCard, LoadError, QuizCard, PageHeader,
} from '@/components/ml/GuidedPlayer';
import { usePredict, PredictPrompt } from '@/components/PredictStep';

/* ── what the page computes ───────────────────────────────
   The tour builds a real HNSW graph (lib/ml/vectorIndex) on 60 seeded 2D
   points and replays its search one expansion at a time: replay() below is
   the library's search loop with every check written down, and the test
   suite holds it to searchHNSW's results and distance counts. The last act
   builds the same index on MiniLM's 202 page vectors and measures recall@10
   against brute force over the 28 graded questions. */

const N2 = 60;
const M2 = 4;
const EFC2 = 16;
const K2 = 3;
const EF2 = 4;
/* The point seed, graph seed and query were picked offline, from 80 point
   sets, 3 graph seeds and a grid of queries, so that: the search starts far
   from q; the top layer holds a few linked points; the descent offers five
   choices between two or more links; the closest link always wins by at
   least 0.4 (visible by eye); the bottom layer stops by the ef rule; the
   result is the exact top 3; and no shortcut beats chance on those five
   choices — not the lowest id, the highest id, nor the link nearest to or
   farthest from the current point. */
const POINT_SEED = 80;
const GRAPH_SEED = 1;
const Q2 = [6.75, 0.5];
const PROMPT_SLOTS = [0, 2, 3, 1, 0];
const M_REAL = 6;
const EFC_REAL = 32;
const K_REAL = 10;
const EF_DEFAULT = 20;
const EF_GRID = [10, 12, 16, 20, 24, 32, 48, 64];
const SCALE_NS = [100, 400, 1600, 6400];
const SCALE_QUERIES = 200;
const XR = [0, 10], YR = [0, 6];

const ACTS = [
    { id: 1, label: 'Graph', icon: Share2 },
    { id: 2, label: 'Layers', icon: Layers },
    { id: 3, label: 'Descend', icon: ArrowDownToLine },
    { id: 4, label: 'Beam (ef)', icon: Gauge },
    { id: 5, label: 'Real vectors', icon: Database },
    { id: 6, label: 'Recap', icon: ListChecks },
];

const f2 = (x) => x.toFixed(2);
const f3 = (x) => x.toFixed(3);
const pt = ([x, y]) => `(${x}, ${y})`;
const euclid = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const ids = (list) => list.map(i => `#${i}`);
const listText = (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);
const trimNum = (x) => String(Number(x.toFixed(2)));

/** Seeded points spread over the plane, at least half a unit apart. */
function makePoints(seed, n) {
    const rng = createRng(seed);
    const pts = [];
    for (let guard = 0; pts.length < n && guard < 20000; guard++) {
        const p = [Math.round((0.3 + rng.next() * 9.4) * 10) / 10, Math.round((0.3 + rng.next() * 5.4) * 10) / 10];
        if (pts.every(o => euclid(o, p) >= 0.5)) pts.push(p);
    }
    return pts;
}

const sqDist = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; } return s; };
const byDist = (a, b) => a.dist - b.dist || a.id - b.id;
function insertSorted(list, item, cap = Infinity) {
    let i = list.length;
    while (i > 0 && byDist(list[i - 1], item) > 0) i--;
    list.splice(i, 0, item);
    if (list.length > cap) list.pop();
}

/**
 * The library's HNSW search with every step written down. Upper layers keep
 * one point (a greedy walk); layer 0 keeps the max(ef, k) closest found. A
 * point is expanded by checking its links on that layer; a link joins the
 * list if the list is not full or it beats the list's worst. The layer ends
 * when nothing is left to expand, or the next point to expand is farther
 * than the list's worst. Distances are squared, as in the library.
 */
function replay(index, points, q, k, ef, { flat = false } = {}) {
    const top = flat ? 0 : index.maxLevel;
    let eps = [{ id: index.entry, dist: sqDist(points[index.entry], q) }];
    let comparisons = 1;
    const layers = [];
    for (let lc = top; lc >= 0; lc--) {
        const width = lc === 0 ? Math.max(ef, k) : 1;
        const visited = new Set(eps.map(e => e.id));
        const cand = eps.map(e => ({ ...e })).sort(byDist);
        const found = cand.map(c => ({ ...c })).slice(0, width);
        const parent = {};
        const events = [];
        let stop = { kind: 'empty' };
        let computed = 0;
        while (cand.length) {
            const c = cand.shift();
            const worst = found[found.length - 1];
            if (found.length >= width && c.dist > worst.dist) { stop = { kind: 'farther', next: c, worst: { ...worst } }; break; }
            const checked = [];
            for (const nb of index.neighbors[c.id][lc] ?? []) {
                if (visited.has(nb)) { checked.push({ id: nb, seen: true }); continue; }
                visited.add(nb);
                const dist = sqDist(points[nb], q);
                computed++;
                const w = found[found.length - 1];
                const added = found.length < width || dist < w.dist;
                if (added) {
                    insertSorted(cand, { id: nb, dist });
                    insertSorted(found, { id: nb, dist }, width);
                    parent[nb] = c.id;
                }
                checked.push({ id: nb, dist, added });
            }
            events.push({ at: { ...c }, checked, found: found.map(f => ({ ...f })), queue: cand.map(f => ({ ...f })) });
        }
        comparisons += computed;
        layers.push({ layer: lc, start: eps[0].id, width, events, stop, found: found.map(f => ({ ...f })), parent, computed });
        eps = found;
    }
    return { layers, results: eps.slice(0, k), comparisons };
}

/** Edges walked on a layer: each expanded point, joined to the point whose links found it. */
const walkedEdges = (layer, upTo = layer.events.length) => layer.events.slice(0, upTo)
    .filter(e => layer.parent[e.at.id] !== undefined).map(e => [layer.parent[e.at.id], e.at.id]);

/** How many points reach each layer: count(level ≥ l). */
const layerCounts = (index) => Array.from({ length: index.maxLevel + 1 }, (_, l) => index.levels.filter(v => v >= l).length);

const POINTS2 = makePoints(POINT_SEED, N2);
const HNSW2 = buildHNSW(POINTS2, { M: M2, efConstruction: EFC2, seed: GRAPH_SEED });
const COUNTS2 = layerCounts(HNSW2);
const TOUR = replay(HNSW2, POINTS2, Q2, K2, EF2);
const FLAT_TOUR = replay(HNSW2, POINTS2, Q2, 1, 1, { flat: true });
const EXACT2 = bruteForce(POINTS2, Q2, K2).results;

/** The index on the real page vectors: recall@10 and cost against ef, and greedy search with and without the layers. */
function prepare(rag) {
    const X = rag.docVectors;
    const index = buildHNSW(X, { M: M_REAL, efConstruction: EFC_REAL, seed: 1 });
    const exact = rag.queryVectors.map(q => bruteForce(X, q, K_REAL).results);
    const nq = rag.queryVectors.length;
    const curve = EF_GRID.map(ef => {
        let recall = 0, cost = 0, nn = 0;
        rag.queryVectors.forEach((q, qi) => {
            const r = searchHNSW(index, X, q, K_REAL, ef);
            recall += recallAtK(r.results, exact[qi]);
            cost += r.comparisons;
            if (r.results[0].id === exact[qi][0].id) nn++;
        });
        return { ef, recall: recall / nq, cost: cost / nq, nn };
    });
    const perLayer = new Array(index.maxLevel + 1).fill(0);
    rag.queryVectors.forEach(q => replay(index, X, q, K_REAL, EF_DEFAULT).layers.forEach(l => { perLayer[l.layer] += l.computed / nq; }));
    const greedy = { layered: 0, flat: 0, layeredCost: 0, flatCost: 0 };
    rag.queryVectors.forEach((q, qi) => {
        const a = searchHNSW(index, X, q, 1, 1), b = searchHNSW({ ...index, maxLevel: 0 }, X, q, 1, 1);
        if (a.results[0].id === exact[qi][0].id) greedy.layered++;
        if (b.results[0].id === exact[qi][0].id) greedy.flat++;
        greedy.layeredCost += a.comparisons / nq;
        greedy.flatCost += b.comparisons / nq;
    });
    const def = curve.find(c => c.ef === EF_DEFAULT);
    const layer0Share = perLayer[0] / (perLayer.reduce((a, x) => a + x, 0) + 1);
    return { index, exact, curve, def, perLayer, layer0Share, greedy, counts: layerCounts(index) };
}

/** Cost against N on random 2D points: brute force, a flat graph and the layered one (same M, ef). */
function measureScale() {
    return SCALE_NS.map(n => {
        const rng = createRng(n);
        const P = Array.from({ length: n }, () => [rng.next() * 10, rng.next() * 6]);
        const index = buildHNSW(P, { M: M_REAL, efConstruction: EFC_REAL, seed: 1 });
        const qr = createRng(7);
        let layered = 0, flat = 0, hitsL = 0, hitsF = 0;
        for (let t = 0; t < SCALE_QUERIES; t++) {
            const q = [qr.next() * 10, qr.next() * 6];
            const exact = bruteForce(P, q, K_REAL).results;
            const a = searchHNSW(index, P, q, K_REAL, EF_DEFAULT), b = searchHNSW({ ...index, maxLevel: 0 }, P, q, K_REAL, EF_DEFAULT);
            layered += a.comparisons / SCALE_QUERIES;
            flat += b.comparisons / SCALE_QUERIES;
            hitsL += recallAtK(a.results, exact) * K_REAL;   // whole numbers, so a perfect run sums exactly
            hitsF += recallAtK(b.results, exact) * K_REAL;
        }
        const total = SCALE_QUERIES * K_REAL;
        return { n, layered, flat, recallL: hitsL / total, recallF: hitsF / total, layers: index.maxLevel + 1 };
    });
}

/** What the walk did after expanding a point, in words. */
function outcome(ev, layer) {
    const fresh = ev.checked.filter(c => !c.seen);
    const d = (x) => f2(Math.sqrt(x));
    if (!fresh.length) return layer > 0 ? `None of #${ev.at.id}'s links is new on layer ${layer}, so the walk stays at #${ev.at.id}. ` : `Nothing new among #${ev.at.id}'s links. `;
    const listed = listText(fresh.map(c => `#${c.id} (${d(c.dist)})`));
    if (layer > 0) {
        const best = [...fresh].sort(byDist)[0];
        return best.dist < ev.at.dist
            ? `Checked ${listed}: #${best.id} is closer than #${ev.at.id} (${d(ev.at.dist)}), so the walk moves to #${best.id}. `
            : `Checked ${listed}: none is closer than #${ev.at.id} (${d(ev.at.dist)}), so layer ${layer} is done. `;
    }
    const joined = fresh.filter(c => c.added).map(c => c.id);
    if (!joined.length) return `Checked ${listed}: none beats the worst in the list. `;
    // A point can get in and be pushed out again by a closer one checked after it.
    const bumped = joined.filter(id => !ev.found.some(f => f.id === id));
    return `Checked ${listed}: ${listText(ids(joined))} ${joined.length === 1 ? 'goes' : 'go'} into the list and the queue${bumped.length ? `, though ${listText(ids(bumped))} ${bumped.length === 1 ? 'is' : 'are'} pushed out of the list again by a closer point checked after ${bumped.length === 1 ? 'it' : 'them'}` : ''}. `;
}

function generateSteps(rag, prep) {
    const steps = [];
    const s = (act, data, explanation) => steps.push({ act, actName: ACTS[act - 1].label, ...data, explanation: explanation.trim() });
    const entry = HNSW2.entry;
    const top = HNSW2.maxLevel;

    // Act 1 — the graph
    s(1, { kind: 'graph' },
        `${N2} points, each linked to its nearest neighbours: up to 2M = ${2 * M2} links per point on this bottom layer. The links are the whole index — no cells, no centroids. To search, start at some point and keep stepping to whichever linked point is closest to q, at ${pt(Q2)}.`);
    const fl = FLAT_TOUR.layers[0];
    const flatPath = [fl.start, ...walkedEdges(fl).map(([, b]) => b)];
    const flatEnd = FLAT_TOUR.results[0].id;
    s(1, { kind: 'flat' },
        `On this layer alone, a greedy walk from #${entry} at ${pt(POINTS2[entry])} goes ${ids(flatPath).join(' → ')} and stops at #${flatEnd}${flatEnd === EXACT2[0].id ? ', the true nearest point' : `, though the true nearest is #${EXACT2[0].id}`}: ${plural(flatPath.length - 1, 'hop')} and ${FLAT_TOUR.comparisons} distances. Every hop is short, because every link joins near neighbours, so the hop count grows with the size of the collection. Long links would cross it faster.`);

    // Act 2 — layers
    const expected = COUNTS2.map((_, l) => trimNum(N2 * M2 ** -l));
    s(2, { kind: 'layers', focus: null },
        `HNSW adds sparser layers on top. Each point draws its highest layer at random, level = ⌊−ln u / ln M⌋ for a uniform u, so P(level ≥ l) = M^(−l). With M = ${M2} the expected counts at layers 0–${top} are ${expected.join(', ')}; this draw put ${COUNTS2.join(', ')} points there.`);
    const topIds = HNSW2.levels.map((l, id) => (l === top ? id : -1)).filter(id => id >= 0);
    s(2, { kind: 'layers', focus: top },
        `On every layer a point is linked to its nearest points on that layer, up to M = ${M2}, so sparse layers have long links: layer ${top} holds only ${listText(ids(topIds))}, spread across the plane. Every search starts at the entry point, #${entry} — the first point drawn to the top layer.`);

    // Acts 3 and 4 — the walk down, then the beam on layer 0
    let prev = null;           // { ev, layer } of the last shown expansion
    let pending = '';          // text about a layer change, to start the next step
    let asked = 0;
    const measured = new Set();   // ids whose distance an upper layer already computed
    let toldAgain = false;
    TOUR.layers.forEach(L => {
        const act = L.layer === 0 ? 4 : 3;
        if (L.layer === 0) {
            s(4, { kind: 'beam', layerIdx: TOUR.layers.indexOf(L), upTo: 0, prevEvent: prev && prev.layer > 0 ? prev.ev : null, prevLayer: prev ? prev.layer : null },
                `${prev ? outcome(prev.ev, prev.layer) : ''}${pending}Layer 0 holds every point. Here the search keeps a list of the ef = ${EF2} closest points found so far instead of one, and a queue of points still to expand, closest first. A checked point goes into both if the list has room or it beats the list's worst. The search stops when the next point in the queue is farther than the worst in the list.`);
            pending = '';
            prev = null;
        }
        L.events.forEach((ev, ei) => {
            const fresh = ev.checked.filter(c => !c.seen);
            if (L.layer > 0) {
                const ask = fresh.length >= 2;
                const answer = ask ? [...fresh].sort(byDist)[0].id : null;
                const dHere = f2(Math.sqrt(ev.at.dist));
                const where = ei === 0 && L.layer === top
                    ? `Start at the entry point #${entry} on layer ${top}, the sparsest, at distance ${dHere} from q.`
                    : `At #${ev.at.id} on layer ${L.layer}, distance ${dHere} from q.`;
                const again = fresh.filter(c => measured.has(c.id)).map(c => c.id);
                const linkText = (fresh.length
                    ? `Its ${fresh.length === 1 ? 'link' : 'links'} not yet checked on this layer: ${listText(ids(fresh.map(c => c.id)))}.`
                    : 'All of its links on this layer were checked already.')
                    + (!again.length ? '' : toldAgain
                        ? ` ${listText(ids(again))} ${again.length === 1 ? 'is' : 'are'} measured again here.`
                        : ` ${listText(ids(again))} ${again.length === 1 ? 'was' : 'were'} measured on a higher layer too, but each layer keeps its own record of what it has checked, so ${again.length === 1 ? 'it is' : 'they are'} measured again.`);
                if (again.length) toldAgain = true;
                s(act, {
                    kind: 'walk', layerIdx: TOUR.layers.indexOf(L), upTo: ei, at: ev.at.id, unchecked: fresh.map(c => c.id),
                    ask, answer, slot: ask ? PROMPT_SLOTS[asked % PROMPT_SLOTS.length] : null,
                    prevEvent: prev && prev.layer === L.layer ? prev.ev : null, prevLayer: prev ? prev.layer : null,
                },
                `${prev ? outcome(prev.ev, prev.layer) : ''}${pending}${where} ${linkText}`);
                if (ask) asked++;
            } else {
                const joined = fresh.filter(c => c.added).length;
                s(4, { kind: 'beam', layerIdx: TOUR.layers.indexOf(L), upTo: ei + 1, at: ev.at.id, prevEvent: ev, prevLayer: 0 },
                    `Expand #${ev.at.id} (${f2(Math.sqrt(ev.at.dist))}), the closest point in the queue. ${outcome(ev, 0)}${joined ? `The list is now ${ids(ev.found.map(f => f.id)).join(', ')}.` : ''}`);
            }
            pending = '';
            prev = { ev, layer: L.layer };
        });
        L.events.forEach(ev => ev.checked.forEach(c => { if (!c.seen) measured.add(c.id); }));
        if (L.layer > 0) {
            const next = TOUR.layers[TOUR.layers.indexOf(L) + 1];
            pending = `Down to layer ${next.layer}, starting from #${L.found[0].id}. `;
        }
    });
    const L0 = TOUR.layers[TOUR.layers.length - 1];
    const resIds = TOUR.results.map(r => r.id);
    const exactIds = EXACT2.map(r => r.id);
    const exactMatch = resIds.every((id, i) => id === exactIds[i]);
    const stopText = L0.stop.kind === 'farther'
        ? `The next point in the queue, #${L0.stop.next.id} at ${f2(Math.sqrt(L0.stop.next.dist))}, is farther than the worst in the list, #${L0.stop.worst.id} at ${f2(Math.sqrt(L0.stop.worst.dist))}: nothing it leads to can be expected to do better, so the search stops.`
        : 'The queue is empty, so the search stops.';
    s(4, { kind: 'beam', layerIdx: TOUR.layers.length - 1, upTo: L0.events.length, done: true },
        `${stopText} The ${K2} closest in the list, ${listText(ids(resIds))}, ${exactMatch ? `are exactly the true ${K2} nearest` : `against the true ${listText(ids(exactIds))}`} — after ${TOUR.comparisons} distances, against ${N2} for brute force.`);

    // Act 5 — real vectors
    const d = prep.def, c10 = prep.curve[0], cTop = prep.curve[prep.curve.length - 1];
    s(5, { kind: 'real', part: 'ef' },
        `The same index on MiniLM's ${rag.docs.length} page vectors, with M = ${M_REAL}: ${prep.counts.join(', ')} pages on layers 0–${prep.counts.length - 1}. Averaged over the 28 questions, ef = ${c10.ef} gives recall@10 of ${f3(c10.recall)} for ${c10.cost.toFixed(1)} distances; ef = ${EF_DEFAULT} gives ${f3(d.recall)} for ${d.cost.toFixed(1)}; ef = ${cTop.ef} gives ${f3(cTop.recall)} for ${cTop.cost.toFixed(1)}. Brute force needs ${rag.docs.length}. ef is the dial: a wider list, more recall, more distances.`);
    s(5, { kind: 'real', part: 'greedy' },
        `A pure greedy walk (ef = 1) finds the single nearest page for only ${prep.greedy.layered} of the 28 questions: it stops at a point none of whose links is closer — a local minimum. Without the upper layers it does worse still, ${prep.greedy.flat} of 28. And the layers are cheap: at ef = ${EF_DEFAULT}, ${Math.round(prep.layer0Share * 100)}% of the distances are computed on layer 0. The layers only pick a good place to start.`);
    s(5, { kind: 'real', part: 'scale' },
        `On ${rag.docs.length} vectors the layers save little. They matter as N grows: the table builds graphs on ${listText(SCALE_NS.map(n => n.toLocaleString('en-US')))} random 2D points and counts distances per query at ef = ${EF_DEFAULT}. Brute force grows with N. A flat graph (layer 0 alone) grows too: its walk crosses the plane in short hops. The layered graph adds about ten distances each time N is multiplied by four, because the top layers cover the distance in a few long hops.`);

    // Act 6 — recap
    s(6, { kind: 'recap' },
        'HNSW is a graph of near neighbours in layers that thin out by a factor of M. Search drops in at the top, walks greedily to the closest point on each layer and descends, then widens to a list of ef on the bottom layer. ef trades distances for recall at query time; M and efConstruction set how well the graph is built. Next: shrink the vectors themselves with product quantization.');
    return steps;
}

function predictFor(step, next) {
    if (!next || step.kind !== 'walk' || !step.ask) return null;
    const sorted = [...step.unchecked].sort((a, b) => a - b);
    const shift = (sorted.indexOf(step.answer) - step.slot + sorted.length) % sorted.length;
    const order = sorted.map((_, i) => sorted[(i + shift) % sorted.length]);
    const L = TOUR.layers[step.layerIdx];
    const ev = L.events[step.upTo];
    const fresh = ev.checked.filter(c => !c.seen).sort(byDist);
    const best = fresh[0];
    const moves = best.dist < ev.at.dist;
    return {
        question: `Of ${listText(ids(sorted))} — #${step.at}'s links not yet checked on layer ${L.layer} — which is closest to q?`,
        options: ids(order),
        correct: order.indexOf(step.answer),
        because: `${listText(fresh.map(c => `#${c.id} is at ${f2(Math.sqrt(c.dist))}`))}. ${moves
            ? `#${best.id} is also closer than #${step.at} (${f2(Math.sqrt(ev.at.dist))}), so the walk moves there.`
            : `But #${step.at} itself is closer (${f2(Math.sqrt(ev.at.dist))}), so the walk stays and layer ${L.layer} is done.`}`,
    };
}

function formulaFor(step, prep) {
    if (!step) return '';
    const dq = (id) => {
        const p = POINTS2[id];
        return String.raw`d(q, x_{${id}}) = \sqrt{(${Q2[0]} - ${p[0]})^2 + (${Q2[1]} - ${p[1]})^2} = ${f2(euclid(p, Q2))}`;
    };
    if (step.kind === 'graph') return String.raw`\text{links per point} \le 2M = ${2 * M2} \text{ on layer 0}, \qquad \le M = ${M2} \text{ above}`;
    if (step.kind === 'flat') return String.raw`\text{greedy on layer 0: } ${FLAT_TOUR.comparisons} \text{ distances of } ${N2}, \qquad ${dq(FLAT_TOUR.results[0].id)}`;
    if (step.kind === 'layers') {
        return String.raw`P(\text{level} \ge l) = M^{-l} \;\Rightarrow\; ${N2} \cdot ${M2}^{-l} = ${COUNTS2.map((_, l) => trimNum(N2 * M2 ** -l)).join(', ')} \quad \text{vs drawn } ${COUNTS2.join(', ')}`;
    }
    if (step.kind === 'walk') return String.raw`${dq(step.at)}, \qquad \text{move to } \arg\min_{j \in \text{links}} d(q, x_j) \text{ if it is smaller}`;
    if (step.kind === 'beam') {
        const L0 = TOUR.layers[step.layerIdx];
        if (step.done && L0.stop.kind === 'farther') {
            return String.raw`d(q, x_{${L0.stop.next.id}}) = ${f2(Math.sqrt(L0.stop.next.dist))} > d(q, x_{${L0.stop.worst.id}}) = ${f2(Math.sqrt(L0.stop.worst.dist))} = \text{worst of } ef \;\Rightarrow\; \text{stop}`;
        }
        if (step.at !== undefined) return dq(step.at);
        return String.raw`\text{keep the } ef = ${EF2} \text{ closest}; \text{ stop when } d(q, \text{next}) > d(q, \text{worst kept})`;
    }
    if (step.kind === 'real') {
        const d = prep.def;
        return String.raw`ef = ${EF_DEFAULT}: \quad \overline{\text{recall@}10} = ${f3(d.recall)}, \qquad \overline{\text{distances}} = ${d.cost.toFixed(1)} \text{ of } 202`;
    }
    return String.raw`P(\text{level} \ge l) = M^{-l}, \qquad \text{search} = \text{greedy descent} + \text{a beam of width } ef \text{ on layer 0}`;
}

const quizQuestions = [
    {
        question: 'What does ef set when an HNSW index is searched?',
        options: [
            'How many links each point keeps',
            'How many closest points the bottom-layer search keeps: more ef, more recall and more distances',
            'How many layers the graph has',
            'How many results are returned',
        ],
        correct: 1,
        explanation: 'ef is the width of the list kept on layer 0. A wider list explores more of the graph before it stops, so it misses fewer neighbours and computes more distances. M (links per point) is fixed when the graph is built; k sets how many results come back.',
    },
    {
        question: 'With M = 4, about what share of the points reach layer 2 or higher?',
        options: ['1/2', '1/4', '1/16', '1/64'],
        correct: 2,
        explanation: 'P(level ≥ l) = M^(−l), so P(level ≥ 2) = 4^(−2) = 1/16. Each layer up holds about a quarter of the one below.',
    },
    {
        question: 'Why does an HNSW search start on the top layer?',
        options: [
            'Its few points have long links, so a few hops cross the whole space before the dense bottom layer refines the answer',
            'The top layer holds the most relevant vectors',
            'The top layer stores exact distances',
            'Only the top layer contains every vector',
        ],
        correct: 0,
        explanation: 'Sparse layers link points that are far apart, so a greedy walk there covers distance quickly. The bottom layer holds every point but only short links; starting there means many short hops, and a greedy walk that stops early more often.',
    },
];

const codeExample = `import numpy as np
rng = np.random.default_rng(0)

M = 4                                             # each layer keeps about 1/M of the one below
levels = np.floor(-np.log(1 - rng.random(100_000)) / np.log(M)).astype(int)
print([float(round((levels >= l).mean(), 4)) for l in range(4)])
# [1.0, 0.2492, 0.0623, 0.0159]                   M**-l = 1, 0.25, 0.0625, 0.0156

X = rng.random((2000, 2))
d2 = ((X[:, None] - X) ** 2).sum(2)
Q, S = rng.random((200, 2)), rng.integers(0, 2000, 200)   # 200 queries, 200 random starts

def greedy(at, q, links):
    while True:
        d = ((X[links[at]] - q) ** 2).sum(1)
        if d.min() >= ((X[at] - q) ** 2).sum():
            return at                             # no link is closer: a local minimum
        at = links[at][d.argmin()]

for K in (8, 16):                                 # one flat layer, each point linked to its K nearest
    links = np.argsort(d2, 1)[:, 1:K + 1]
    hits = sum(greedy(s, q, links) == ((X - q) ** 2).sum(1).argmin() for q, s in zip(Q, S))
    print(K, hits)                                # walks ending at the true nearest, of 200
# 8 123
# 16 198`;

/* ── scenes ─────────────────────────────────────────────── */

const LAYER_COLORS = ['#e879f9', '#38bdf8', '#a78bfa', '#fbbf24', '#fb923c', '#2dd4bf', '#a3e635'];
const Q_COLOR = MATH_COLORS.result;
const EXACT_COLOR = '#4ade80';

function Ring({ at, r = 9, color, width = 2, dashed = false }) {
    const { toScreen } = usePlane();
    const [x, y] = toScreen(at);
    return <circle cx={x} cy={y} r={r} fill="none" stroke={color} strokeWidth={width} strokeDasharray={dashed ? '3 3' : undefined} />;
}

/** One layer's links, without duplicates (links can be one-way after pruning). */
function layerEdges(index, layer) {
    const seen = new Set(), out = [];
    index.neighbors.forEach((nb, a) => (nb[layer] ?? []).forEach(b => {
        const key = a < b ? `${a}-${b}` : `${b}-${a}`;
        if (!seen.has(key)) { seen.add(key); out.push([a, b]); }
    }));
    return out;
}

/** A layer of an HNSW graph over POINTS2 (every 2D graph on this page is built on them). */
function GraphPlane({ index, layer, q, paths = [], at = null, unchecked = [], checked = [], found = [], exact = [], labelIds = [], onDragQ, ariaLabel }) {
    const edges = useMemo(() => layerEdges(index, layer), [index, layer]);
    const foundSet = new Set(found);
    return (
        <Plane2D xRange={XR} yRange={YR} grid={1} axes={false} tickLabels={false} ariaLabel={ariaLabel}>
            {edges.map(([a, b]) => <Segment key={`e${a}-${b}`} from={POINTS2[a]} to={POINTS2[b]} color="#334155" width={1} />)}
            {paths.map(({ layer: l, edges: pe }) => pe.map(([a, b], i) => (
                <Segment key={`p${l}-${i}`} from={POINTS2[a]} to={POINTS2[b]} color={LAYER_COLORS[l % LAYER_COLORS.length]} width={3.5} />
            )))}
            {at !== null && unchecked.map(id => <Segment key={`u${id}`} from={POINTS2[at]} to={POINTS2[id]} color={MATH_COLORS.a} width={2} dashed />)}
            {at !== null && checked.map(c => (
                <Segment key={`c${c.id}`} from={POINTS2[at]} to={POINTS2[c.id]} color={c.added ? EXACT_COLOR : '#64748b'} width={2} dashed={!c.added} />
            ))}
            {exact.map(id => <Ring key={`x${id}`} at={POINTS2[id]} color={EXACT_COLOR} r={9} />)}
            {POINTS2.map((p, id) => {
                const lv = index.levels[id];
                const on = lv >= layer;
                const color = foundSet.has(id) ? Q_COLOR : on ? '#e2e8f0' : '#334155';
                return <Point key={id} at={p} r={on ? 3 + Math.min(lv, 4) * 1.1 : 2.5} color={color} />;
            })}
            {at !== null && <Ring at={POINTS2[at]} color={MATH_COLORS.a} r={11} width={2.5} />}
            {labelIds.map(id => <Label key={`l${id}`} at={POINTS2[id]} dx={7} dy={13} size={10} color="#cbd5e1">{`#${id}`}</Label>)}
            <Point at={q} r={7} color={Q_COLOR} onDrag={onDragQ} snap={0.1} ariaLabel="Query q" />
            <Label at={q} dx={9} dy={-9} color={Q_COLOR} weight={700}>q</Label>
        </Plane2D>
    );
}

function LayerChips({ counts, current }) {
    return (
        <div className="space-y-1">
            {[...counts.keys()].reverse().map(l => (
                <div key={l} className={`flex items-center justify-between rounded-md px-2.5 py-1 text-xs border ${l === current ? 'border-pink-500/50 bg-pink-500/10 text-pink-100' : 'border-slate-700/50 text-slate-400'}`}>
                    <span className="flex items-center gap-1.5"><span className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: LAYER_COLORS[l % LAYER_COLORS.length] }} />Layer {l}</span>
                    <span className="font-mono">{counts[l]} points</span>
                </div>
            ))}
        </div>
    );
}

function CheckTable({ title, ev }) {
    const fresh = ev.checked.filter(c => !c.seen);
    if (!fresh.length) return <p className="text-xs text-slate-500">{title}: no new links.</p>;
    return (
        <div>
            <p className="text-xs text-slate-400 mb-1">{title}: from #{ev.at.id} ({f2(Math.sqrt(ev.at.dist))})</p>
            <div className="flex flex-wrap gap-1.5">
                {[...fresh].sort(byDist).map(c => (
                    <span key={c.id} className={`font-mono text-[11px] px-1.5 py-0.5 rounded border ${c.added ? 'border-emerald-500/40 text-emerald-200 bg-emerald-500/10' : 'border-slate-700 text-slate-400'}`}>
                        #{c.id} {f2(Math.sqrt(c.dist))}
                    </span>
                ))}
            </div>
        </div>
    );
}

/** Paths walked on every layer above `layerIdx`, plus this layer up to `upTo` expansions. */
function pathsUpTo(run, layerIdx, upTo) {
    return run.layers.slice(0, layerIdx + 1).map((L, i) => ({ layer: L.layer, edges: walkedEdges(L, i === layerIdx ? upTo + 1 : L.events.length) }));
}

function WalkScene({ step }) {
    const L = TOUR.layers[step.layerIdx];
    const paths = pathsUpTo(TOUR, step.layerIdx, step.upTo);
    const walked = paths.flatMap(p => p.edges.flat());
    const labelIds = [...new Set([HNSW2.entry, step.at, ...step.unchecked, ...walked])];
    return (
        <div className="grid grid-cols-1 xl:grid-cols-5 gap-4 items-start w-full">
            <div className="xl:col-span-3">
                <GraphPlane index={HNSW2} layer={L.layer} q={Q2} paths={paths} at={step.at} unchecked={step.unchecked} labelIds={labelIds} ariaLabel={`Layer ${L.layer} of the graph`} />
            </div>
            <div className="xl:col-span-2 space-y-3">
                <LayerChips counts={COUNTS2} current={L.layer} />
                {step.prevEvent && <CheckTable title={`Last check, layer ${step.prevLayer}`} ev={step.prevEvent} />}
                <p className="text-[11px] text-slate-500">Dashed amber: links about to be checked. Thick lines: the walk so far, coloured by layer. Bigger dots reach higher layers.</p>
            </div>
        </div>
    );
}

function BeamScene({ step }) {
    const L = TOUR.layers[step.layerIdx];
    const ev = step.upTo > 0 ? L.events[step.upTo - 1] : null;
    const found = ev ? ev.found : [{ id: L.start, dist: sqDist(POINTS2[L.start], Q2) }];
    const queue = ev ? ev.queue : found;
    const paths = pathsUpTo(TOUR, step.layerIdx, Math.max(0, step.upTo - 1));
    const exact = step.done ? EXACT2.map(r => r.id) : [];
    const labelIds = [...new Set([...found.map(f => f.id), ...queue.map(f => f.id), ...(ev ? ev.checked.map(c => c.id) : [])])];
    const worst = found.length >= EF2 ? found[found.length - 1].id : null;
    return (
        <div className="grid grid-cols-1 xl:grid-cols-5 gap-4 items-start w-full">
            <div className="xl:col-span-3">
                <GraphPlane index={HNSW2} layer={0} q={Q2} paths={paths} at={ev && !step.done ? ev.at.id : null}
                    checked={ev && !step.done ? ev.checked.filter(c => !c.seen) : []} found={found.map(f => f.id)} exact={exact} labelIds={labelIds} ariaLabel="Layer 0 beam search" />
            </div>
            <div className="xl:col-span-2 space-y-3">
                <div className="grid grid-cols-2 gap-2">
                    {[[`List (ef = ${EF2})`, found, true], ['Queue', queue, false]].map(([title, list, isList]) => (
                        <div key={title} className="bg-slate-800/40 rounded-lg p-2 border border-slate-700/50">
                            <p className="text-[11px] text-slate-400 mb-1">{title}</p>
                            {list.length ? list.map(f => (
                                <p key={f.id} className={`font-mono text-xs flex justify-between ${isList && f.id === worst ? 'text-amber-300' : isList ? 'text-pink-200' : 'text-slate-300'}`}>
                                    <span>#{f.id}</span><span>{f2(Math.sqrt(f.dist))}</span>
                                </p>
                            )) : <p className="text-xs text-slate-500">empty</p>}
                        </div>
                    ))}
                </div>
                <p className="text-[11px] text-slate-500">Amber in the list: its worst, the bar a new point must beat while the list is full.{step.done ? ' Green rings: the true 3 nearest.' : ''}</p>
                <p className="text-xs text-slate-400 font-mono">{TOUR.comparisons} distances in all · brute force {N2}</p>
            </div>
        </div>
    );
}

function LayersScene({ focus }) {
    return (
        <div className="grid grid-cols-2 gap-3 w-full">
            {[...COUNTS2.keys()].reverse().map(l => (
                <div key={l} className={`rounded-lg border p-2 ${focus === l ? 'border-pink-500/50' : 'border-slate-700/50'}`}>
                    <p className="text-xs text-slate-300 mb-1 flex justify-between">
                        <span><span className="inline-block w-2 h-2 rounded-full mr-1.5" style={{ background: LAYER_COLORS[l] }} />Layer {l}</span>
                        <span className="font-mono text-slate-400">{COUNTS2[l]} drawn · {trimNum(N2 * M2 ** -l)} expected</span>
                    </p>
                    <GraphPlane index={HNSW2} layer={l} q={Q2} labelIds={l >= 2 ? HNSW2.levels.map((v, id) => (v >= l ? id : -1)).filter(id => id >= 0) : []} ariaLabel={`Layer ${l}`} />
                </div>
            ))}
        </div>
    );
}

const recallText = (x) => (x === 1 ? '1' : x.toFixed(4));

function ScaleTable({ rows }) {
    if (!rows) return <LoadingCard text="Building graphs on up to 6,400 points…" rows={2} />;
    return (
        <div className="space-y-2">
            <table className="w-full text-xs">
                <thead>
                    <tr className="text-slate-500 text-left border-b border-slate-700/50">
                        <th className="py-1 pr-2 font-medium">N</th>
                        <th className="py-1 pr-2 font-medium text-right">Brute force</th>
                        <th className="py-1 pr-2 font-medium text-right">Flat graph</th>
                        <th className="py-1 pr-2 font-medium text-right">HNSW</th>
                        <th className="py-1 font-medium text-right">Layers</th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map(r => (
                        <tr key={r.n} className="border-b border-slate-800/80 text-slate-300 font-mono">
                            <td className="py-1 pr-2">{r.n.toLocaleString('en-US')}</td>
                            <td className="py-1 pr-2 text-right">{r.n.toLocaleString('en-US')}</td>
                            <td className="py-1 pr-2 text-right">{r.flat.toFixed(1)}</td>
                            <td className="py-1 pr-2 text-right text-pink-200">{r.layered.toFixed(1)}</td>
                            <td className="py-1 text-right">{r.layers}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
            <div className="space-y-1.5">
                {rows.map(r => (
                    <div key={r.n} className="flex items-center gap-2 text-[11px]">
                        <span className="w-10 font-mono text-slate-500 text-right">{r.n.toLocaleString('en-US')}</span>
                        <div className="flex-1 h-3 bg-slate-800 rounded relative overflow-hidden">
                            <div className="absolute inset-y-0 left-0 bg-slate-600" style={{ width: `${Math.min(100, (r.flat / r.n) * 100)}%` }} />
                            <div className="absolute inset-y-0 left-0 bg-pink-400" style={{ width: `${Math.min(100, (r.layered / r.n) * 100)}%` }} />
                        </div>
                    </div>
                ))}
                <p className="text-[11px] text-slate-500">
                    Bars: share of brute force&apos;s distances. Pink HNSW, grey a flat graph. Mean recall@10 over {SCALE_QUERIES} queries per size:
                    HNSW {rows.map(r => recallText(r.recallL)).join(', ')}; flat {rows.map(r => recallText(r.recallF)).join(', ')}.
                </p>
            </div>
        </div>
    );
}

/** Builds the scaling table off the click that opened it, so the step changes at once. */
function useScale(enabled) {
    const [rows, setRows] = useState(null);
    useEffect(() => {
        if (!enabled || rows) return undefined;
        const t = setTimeout(() => setRows(measureScale()), 30);
        return () => clearTimeout(t);
    }, [enabled, rows]);
    return rows;
}

function RealScene({ prep, part, rag }) {
    const scale = useScale(part === 'scale');
    const box = (on) => `rounded-xl border p-3 ${on ? 'border-pink-500/40 bg-pink-500/5' : 'border-slate-700/50 bg-slate-800/30'}`;
    return (
        <div className="space-y-3 w-full">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                <ShapeTag names={['pages', 'd']} shape={[rag.docs.length, rag.dims]} />
                <span>MiniLM page vectors · M = {M_REAL} · efConstruction = {EFC_REAL} · 28 graded questions</span>
            </div>
            {part === 'scale' ? <ScaleTable rows={scale} /> : (
                <>
                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                        <div className={box(part === 'ef')}>
                            <p className="text-xs text-slate-400 mb-2">Mean recall@10 against ef</p>
                            <LossChart series={[{ name: 'recall@10', color: '#f472b6', points: prep.curve.map(c => ({ x: c.ef, y: c.recall })) }]}
                                yMin={0.7} yMax={1} xLabel="ef" format={f3} ariaLabel="Recall at 10 against ef" />
                        </div>
                        <div className={box(part === 'ef')}>
                            <p className="text-xs text-slate-400 mb-2">Mean distances per query</p>
                            <LossChart series={[
                                { name: 'HNSW', color: '#38bdf8', points: prep.curve.map(c => ({ x: c.ef, y: c.cost })) },
                                { name: 'brute force', color: '#64748b', dashed: true, points: prep.curve.map(c => ({ x: c.ef, y: rag.docs.length })) },
                            ]} yMin={0} xLabel="ef" format={v => v.toFixed(1)} ariaLabel="Distances per query against ef" />
                        </div>
                    </div>
                    {part === 'greedy' && (
                        <div className="grid grid-cols-3 gap-3 text-center">
                            {[
                                [`${prep.greedy.layered}/28`, 'nearest page found by a greedy walk (ef = 1)'],
                                [`${prep.greedy.flat}/28`, 'the same, without the upper layers'],
                                [`${Math.round(prep.layer0Share * 100)}%`, `of distances on layer 0 at ef = ${EF_DEFAULT}`],
                            ].map(([v, l]) => (
                                <div key={l} className="bg-slate-800/40 rounded-xl p-3 border border-pink-500/30">
                                    <p className="text-2xl font-bold text-pink-200">{v}</p>
                                    <p className="text-xs text-slate-500">{l}</p>
                                </div>
                            ))}
                        </div>
                    )}
                </>
            )}
        </div>
    );
}

function FlatScene() {
    const fl = FLAT_TOUR.layers[0];
    const edges = walkedEdges(fl);
    const labelIds = [...new Set([fl.start, ...edges.flat()])];
    return (
        <div className="space-y-2 w-full">
            <GraphPlane index={HNSW2} layer={0} q={Q2} paths={[{ layer: 0, edges }]} found={[FLAT_TOUR.results[0].id]} exact={[EXACT2[0].id]} labelIds={labelIds} ariaLabel="Greedy walk on the bottom layer" />
            <p className="text-xs text-center text-slate-500">Pink path: a greedy walk on layer 0 from #{HNSW2.entry}. Green ring: the true nearest point.</p>
        </div>
    );
}

function Recap() {
    const cards = [
        ['A graph of neighbours', `Each point links to its nearest points: up to 2M on layer 0, M above. Search is a walk along those links towards q.`],
        ['Layers thin out by M', 'P(level ≥ l) = M^(−l). The sparse top layers have long links, so a few hops cross the space; layer 0 refines.'],
        ['ef is the query-time dial', 'Layer 0 keeps the ef closest found. Wider means more recall and more distances; ef = 1 is a greedy walk that stops at local minima.'],
        ['Cost grows slowly with N', 'On 2D points the layered graph adds a few distances each time N quadruples; brute force grows with N.'],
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
    if (step.kind === 'graph') {
        return (
            <div className="space-y-2 w-full">
                <GraphPlane index={HNSW2} layer={0} q={Q2} ariaLabel="The bottom layer of the graph" />
                <p className="text-xs text-center text-slate-500">Layer 0: every point and its links. Bigger dots also reach higher layers.</p>
            </div>
        );
    }
    if (step.kind === 'flat') return <FlatScene />;
    if (step.kind === 'layers') return <LayersScene focus={step.focus} />;
    if (step.kind === 'walk') return <WalkScene step={step} />;
    if (step.kind === 'beam') return <BeamScene step={step} />;
    if (step.kind === 'real') return <RealScene prep={prep} part={step.part} rag={rag} />;
    return <Recap />;
}

/* ── explore ────────────────────────────────────────────── */

function Explore2D({ state, setState }) {
    const { q, k, ef, M, flat } = state;
    const index = useMemo(() => buildHNSW(POINTS2, { M, efConstruction: EFC2, seed: GRAPH_SEED }), [M]);
    const run = useMemo(() => replay(index, POINTS2, q, k, ef, { flat }), [index, q, k, ef, flat]);
    const exact = useMemo(() => bruteForce(POINTS2, q, k).results, [q, k]);
    const recall = recallAtK(run.results, exact);
    const counts = layerCounts(index);
    const set = (patch) => setState(s => ({ ...s, ...patch }));
    const paths = run.layers.map(L => ({ layer: L.layer, edges: walkedEdges(L) }));
    return (
        <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-400">Drag q (or focus it and use the arrow keys). Green rings: the exact {k} nearest. Pink: what the search returns.</p>
                <ModeTabs modes={[['layered', 'All layers'], ['flat', 'Layer 0 only']]} mode={flat ? 'flat' : 'layered'} setMode={(m) => set({ flat: m === 'flat' })} accent="pink" />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-5 gap-4 items-start">
                <div className="md:col-span-3">
                    <GraphPlane index={index} layer={0} q={q} paths={paths} found={run.results.map(r => r.id)} exact={exact.map(r => r.id)}
                        onDragQ={(p) => set({ q: [Math.max(0, Math.min(10, p[0])), Math.max(0, Math.min(6, p[1]))] })} ariaLabel="Explore: drag the query" />
                    <p className="text-xs text-center font-mono text-slate-400 mt-1">q = {pt(q.map(trimNum))}</p>
                </div>
                <div className="md:col-span-2 space-y-3">
                    <ParamSlider label="ef" value={ef} onChange={(v) => set({ ef: v })} min={1} max={12} accent="pink" />
                    <ParamSlider label="k" value={k} onChange={(v) => set({ k: v })} min={1} max={5} accent="pink" />
                    <ParamSlider label="M (rebuilds the graph)" value={M} onChange={(v) => set({ M: v })} min={3} max={8} accent="pink" />
                    <div className="grid grid-cols-2 gap-2 text-center">
                        <div className="bg-slate-800/40 rounded-lg p-2 border border-slate-700/50">
                            <p className="text-xl font-bold text-pink-200 font-mono">{run.comparisons}</p>
                            <p className="text-[11px] text-slate-500">distances (brute force {N2})</p>
                        </div>
                        <div className="bg-slate-800/40 rounded-lg p-2 border border-slate-700/50">
                            <p className="text-xl font-bold text-pink-200 font-mono">{Math.round(recall * k)}/{k}</p>
                            <p className="text-[11px] text-slate-500">recall@{k} = {f2(recall)}</p>
                        </div>
                    </div>
                    <div className="space-y-1 text-xs">
                        {run.layers.map(L => {
                            const path = [L.start, ...walkedEdges(L).map(([, b]) => b)];
                            return (
                                <p key={L.layer} className="flex gap-2">
                                    <span className="inline-block w-2.5 h-2.5 rounded-full mt-1 flex-shrink-0" style={{ background: LAYER_COLORS[L.layer % LAYER_COLORS.length] }} />
                                    <span className="text-slate-400 flex-shrink-0">Layer {L.layer} ({counts[L.layer]}):</span>
                                    <span className="font-mono text-slate-300 break-words min-w-0">{L.layer > 0 ? ids(path).join(' → ') : `${L.events.length} expanded, ${L.computed} distances`}</span>
                                </p>
                            );
                        })}
                    </div>
                </div>
            </div>
            {k > ef && <p className="text-xs text-slate-500">ef is below k, so the bottom layer keeps k = {k} points: the list is never narrower than the answer.</p>}
        </div>
    );
}

function ExploreReal({ rag, prep, state, setState }) {
    const { qi, ef, broken } = state;
    const vecs = rag.docVectors;
    const q = rag.queryVectors[qi];
    const exact = prep.exact[qi];
    const res = useMemo(() => searchHNSW(prep.index, vecs, q, K_REAL, ef), [prep, vecs, q, ef]);
    // Summed first and divided once, as prepare() does, so the two agree to the last digit.
    const all = useMemo(() => {
        const sum = rag.queryVectors.reduce((a, qq, i) => {
            const r = searchHNSW(prep.index, vecs, qq, K_REAL, ef);
            return { recall: a.recall + recallAtK(r.results, prep.exact[i]), cost: a.cost + r.comparisons };
        }, { recall: 0, cost: 0 });
        const nq = rag.queryVectors.length;
        return { recall: sum.recall / nq, cost: sum.cost / nq };
    }, [prep, vecs, rag, ef]);
    const greedyRun = useMemo(() => (broken ? replay(prep.index, vecs, q, 1, 1, { flat: true }) : null), [broken, prep, vecs, q]);
    const found = new Set(res.results.map(r => r.id));
    const truth = new Set(exact.map(r => r.id));
    const recall = recallAtK(res.results, exact);
    const set = (patch) => setState(s => ({ ...s, ...patch }));
    return (
        <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <ShapeTag names={['pages', 'd']} shape={[rag.docs.length, rag.dims]} />
                    <span>layers {prep.counts.join(' / ')}</span>
                </div>
                {broken ? (
                    <button onClick={() => set({ broken: false })} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700">
                        <RotateCcw className="h-4 w-4" />Repair
                    </button>
                ) : (
                    <button onClick={() => set({ broken: true })} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-200 border border-amber-500/30 hover:bg-amber-500/25">
                        <Unplug className="h-4 w-4" />Greedy walk, no upper layers
                    </button>
                )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <label className="text-xs text-slate-400" htmlFor="hnsw-query">Question</label>
                <select id="hnsw-query" value={qi} onChange={e => set({ qi: Number(e.target.value) })}
                    className="min-w-0 max-w-full flex-1 bg-slate-800 border border-slate-700 rounded px-2 py-1.5 text-xs text-slate-100">
                    {rag.queries.map((x, i) => <option key={x.id} value={i}>{x.text}</option>)}
                </select>
            </div>
            {broken && greedyRun && (
                <BreakNote>
                    Starting at the entry page on layer 0 and always stepping to the closest link, the walk stops after {plural(greedyRun.layers[0].events.length - 1, 'hop')} at &ldquo;{rag.docs[greedyRun.results[0].id].title}&rdquo;{greedyRun.results[0].id === exact[0].id ? ', which is the nearest page' : <>, but the nearest page is &ldquo;{rag.docs[exact[0].id].title}&rdquo;</>}. Over all 28 questions this finds the nearest page {prep.greedy.flat} times; with the upper layers, {prep.greedy.layered}; with a list of ef = {EF_DEFAULT}, {prep.def.nn}.
                </BreakNote>
            )}
            <ParamSlider label="ef" value={ef} onChange={(v) => set({ ef: v })} min={10} max={64} accent="pink" />
            <div className="grid grid-cols-3 gap-2 text-center">
                <div className="bg-slate-800/40 rounded-lg p-2 border border-slate-700/50">
                    <p className="text-xl font-bold text-pink-200 font-mono">{res.comparisons}</p>
                    <p className="text-[11px] text-slate-500">distances (brute force {rag.docs.length})</p>
                </div>
                <div className="bg-slate-800/40 rounded-lg p-2 border border-slate-700/50">
                    <p className="text-xl font-bold text-pink-200 font-mono">{Math.round(recall * K_REAL)}/{K_REAL}</p>
                    <p className="text-[11px] text-slate-500">this question</p>
                </div>
                <div className="bg-slate-800/40 rounded-lg p-2 border border-slate-700/50">
                    <p className="text-xl font-bold text-pink-200 font-mono">{f3(all.recall)}</p>
                    <p className="text-[11px] text-slate-500">mean recall@10, all 28 ({all.cost.toFixed(1)} distances)</p>
                </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {[['Exact top 10 (brute force)', exact, (id) => found.has(id)], ['HNSW top 10', res.results, (id) => truth.has(id)]].map(([title, list, good]) => (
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
        </div>
    );
}

function Explore({ data, prep, state, setState, error, retry }) {
    const sub = (key) => (f) => setState(s => ({ ...s, [key]: typeof f === 'function' ? f(s[key]) : f }));
    return (
        <div className="space-y-4">
            <ModeTabs modes={[['2d', '60 points in 2D'], ['real', 'MiniLM pages']]} mode={state.tab} setMode={(m) => setState(s => ({ ...s, tab: m }))} accent="pink" />
            {state.tab === '2d' ? <Explore2D state={state.toy} setState={sub('toy')} /> : error ? (
                <LoadError what="The MiniLM page vectors" error={error} onRetry={retry} accent="pink" />
            ) : !data || !prep ? <LoadingCard text="Loading MiniLM page vectors (200 KB)…" /> : (
                <ExploreReal rag={data} prep={prep} state={state.real} setState={sub('real')} />
            )}
        </div>
    );
}

export default function HnswPage() {
    const { data, error, retry } = useLoaded(loadRagData);
    const [mode, setMode] = useState('guided');
    const [explore, setExplore] = useState({ tab: '2d', toy: { q: Q2, k: K2, ef: EF2, M: M2, flat: false }, real: { qi: 10, ef: EF_DEFAULT, broken: false } });
    const [quizState, setQuizState] = useState({ current: 0, selected: null, answered: false, score: 0, complete: false });
    const prep = useMemo(() => (data ? prepare(data) : null), [data]);
    const stepHistory = useMemo(() => (data && prep ? generateSteps(data, prep) : []), [data, prep]);
    const play = useStepPlayback(stepHistory, 1700);
    const predict = usePredict(stepHistory, play.current, predictFor, play.pause);
    const step = play.step;

    return (
        <div className="min-h-screen bg-slate-950">
            <PageHeader section="RAG and Vector Search" sectionHref="/rag-and-vector-search" title="HNSW" accent="pink"
                buildsOn={[['Nearest-Neighbor Search', '/rag-and-vector-search/nearest-neighbor-search'], ['Graph search', '/graph-algorithms/breadth-first-search']]}>
                Hierarchical Navigable Small World graphs: link every vector to its near neighbours, stack sparser layers on top, and search by walking greedily down them. Watch a real graph get searched, then turn ef and see recall and cost move.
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

                    <InCode title="Layer sizes and greedy walks, in NumPy" code={codeExample} />
                </div>

                <aside className="space-y-4">
                    <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-5">
                        <h2 className="text-sm font-semibold text-white mb-3">Where these settings live</h2>
                        <p className="text-sm text-slate-400 leading-relaxed">
                            FAISS&apos;s <code className="text-pink-300">IndexHNSWFlat</code> takes M when it is built, with <code className="text-pink-300">efConstruction</code> and <code className="text-pink-300">efSearch</code> on its <code className="text-pink-300">hnsw</code> field; pgvector&apos;s hnsw index takes <code className="text-pink-300">m</code> and <code className="text-pink-300">ef_construction</code>, and <code className="text-pink-300">hnsw.ef_search</code> at query time.
                        </p>
                        <p className="text-xs text-slate-500 mt-3">M and efConstruction decide how good the graph is and how much memory its links take; ef is the one you can change per query.</p>
                    </div>

                    <Misconception claim="Walking the graph always ends at the true nearest neighbour.">
                        <p>A walk stops wherever no link is closer: a local minimum, not necessarily the answer. On MiniLM&apos;s pages a greedy walk (ef = 1) finds the nearest page for {prep ? prep.greedy.layered : 17} of 28 questions, and without the upper layers for {prep ? prep.greedy.flat : 7}.</p>
                        <p>Widening the list fixes most of it: at ef = {EF_DEFAULT}, {prep ? prep.def.nn : 27} of 28, and recall@10 of {prep ? f3(prep.def.recall) : '0.957'} for {prep ? prep.def.cost.toFixed(1) : '97.6'} distances.</p>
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
