"use client";

import React, { useMemo, useState } from 'react';
import {
    Compass, MousePointer2, Ruler, Trophy, Maximize2, CircleDot, Database, Scale, ListChecks, RotateCcw,
} from 'lucide-react';
import { loadWordVectors, loadRagData } from '@/lib/ml/embeddings';
import useLoaded from '@/lib/ml/useLoaded';
import { createRng } from '@/lib/random';
import ShapeTag from '@/components/ml/ShapeTag';
import SourceChip from '@/components/ml/SourceChip';
import InCode from '@/components/ml/InCode';
import Tex from '@/components/math/Tex';
import Plane2D, { Vector, Segment, Polygon, Label, MATH_COLORS } from '@/components/math/Plane2D';
import GuidedPlayer, {
    useStepPlayback, ExplanationBox, ModeTabs, Misconception, BreakNote, LoadingCard, LoadError, QuizCard, PageHeader,
} from '@/components/ml/GuidedPlayer';
import { usePredict, PredictPrompt } from '@/components/PredictStep';

/* ── what the page measures ───────────────────────────────
   The 2D contests are generated from a seeded search (makeConfigs), so every
   winner is computed, not chosen. The real-data acts rank this site's 202
   page descriptions for the 28 graded questions with all three metrics:
   on MiniLM's unit-length vectors, and on averaged GloVe vectors, whose
   lengths vary. */

const loadAll = () => Promise.all([loadWordVectors(), loadRagData()]).then(([wv, rag]) => ({ wv, rag }));

const LABELS = ['A', 'B', 'C', 'D'];
const RANGE = [-1.5, 5];
const INTRO = { q: [3, 1], d: [1, 2] };
const LENGTH_DEMO = { q: [3, 1], docs: [[2.5, 1], [1.5, 2.5], [3.5, -0.5], [1, 1.5]] };
const STRETCH = 3;
const REAL_QUERY = 23;                    // "angle between two vectors"
const CONFIG_SEED = 2718;
/* Nine contests: which metric is asked, and which label the winner gets.
   Each metric's three answers use three different labels, and every label
   wins two or three times. */
const PLAN = [['cos', 0], ['dot', 1], ['l2', 2], ['dot', 3], ['l2', 1], ['cos', 2], ['l2', 0], ['cos', 3], ['dot', 0]];
const METRICS = {
    cos: { name: 'cosine similarity', best: 'highest', short: 'cos' },
    dot: { name: 'dot product', best: 'highest', short: 'dot' },
    l2: { name: 'Euclidean distance', best: 'lowest', short: 'dist' },
};

const ACTS = [
    { id: 1, label: 'Three measures', icon: Ruler },
    { id: 2, label: 'Which one wins?', icon: Trophy },
    { id: 3, label: 'Length matters', icon: Maximize2 },
    { id: 4, label: 'Normalise', icon: CircleDot },
    { id: 5, label: 'Real embeddings', icon: Database },
    { id: 6, label: 'Unequal lengths', icon: Scale },
    { id: 7, label: 'Recap', icon: ListChecks },
];

const f2 = (x) => x.toFixed(2);
const f3 = (x) => x.toFixed(3);
const f4 = (x) => x.toFixed(4);
const deg = (x) => `${Math.round(x)}°`;
const pt = ([x, y]) => `(${x}, ${y})`;
const par = (x) => (x < 0 ? `(${x})` : `${x}`);   // a negative factor in a product

function dotN(a, b) {
    let s = 0;
    for (let i = 0; i < a.length; i++) s += a[i] * b[i];
    return s;
}
const norm = (a) => Math.sqrt(dotN(a, a));
const cosOf = (a, b) => dotN(a, b) / (norm(a) * norm(b));
function distOf(a, b) {
    let s = 0;
    for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2;
    return Math.sqrt(s);
}
const unit = (a) => { const n = norm(a); return a.map(x => x / n); };
const angleDeg = (a, b) => (Math.acos(Math.max(-1, Math.min(1, cosOf(a, b)))) * 180) / Math.PI;
const argmax = (xs) => xs.reduce((b, x, i) => (x > xs[b] ? i : b), 0);

/** Every number the contest table shows, for each document. */
const scoresOf = (q, docs) => docs.map(d => ({ cos: cosOf(q, d), dot: dotN(q, d), l2: distOf(q, d), len: norm(d), angle: angleDeg(q, d) }));

/** Document indices best first: highest cos or dot, lowest distance; ties by index. */
function rankOf(sc, metric) {
    const sign = metric === 'l2' ? 1 : -1;
    return sc.map((_, i) => i).sort((i, j) => sign * (sc[i][metric] - sc[j][metric]) || i - j);
}
const winnerOf = (sc, metric) => rankOf(sc, metric)[0];

/** Is the winner clear enough to judge from the picture? */
function marginOk(sc, metric) {
    const [a, b] = rankOf(sc, metric);
    if (metric === 'cos') return sc[b].angle - sc[a].angle >= 10;
    if (metric === 'dot') return sc[a].dot > 0 && sc[a].dot - sc[b].dot >= 0.15 * sc[a].dot;
    return sc[b].l2 >= 1.2 * sc[a].l2;
}

/** Nine query-and-four-documents pictures in which the three metrics pick
    three different winners, each by a clear margin. Seeded, so they never
    change. The asked metric's winner is moved to the planned label. */
function makeConfigs(seed = CONFIG_SEED) {
    const rng = createRng(seed);
    const half = (x) => Math.round(x * 2) / 2;
    return PLAN.map(([metric, label]) => {
        for (let t = 0; t < 100000; t++) {
            const a = ((10 + rng.next() * 70) * Math.PI) / 180, L = 2 + rng.next() * 1.5;
            const q = [half(L * Math.cos(a)), half(L * Math.sin(a))];
            const docs = Array.from({ length: 4 }, () => [half(-1 + rng.next() * 5.5), half(-1 + rng.next() * 5.5)]);
            if (docs.some(d => norm(d) < 1)) continue;
            // Every arrow and label stays visible: no tip within 0.75 of another,
            // and no document within 5° of q's direction.
            const tips = [q, ...docs];
            if (tips.some((u, i) => tips.some((v, j) => j > i && distOf(u, v) < 0.75))) continue;
            const sc = scoresOf(q, docs);
            if (sc.some(x => x.angle < 5)) continue;
            const w = { cos: winnerOf(sc, 'cos'), dot: winnerOf(sc, 'dot'), l2: winnerOf(sc, 'l2') };
            if (new Set(Object.values(w)).size < 3) continue;
            if (!['cos', 'dot', 'l2'].every(m => marginOk(sc, m))) continue;
            if (metric !== 'dot' && argmax(sc.map(s => s.len)) === w[metric]) continue;
            const others = rng.shuffle([0, 1, 2, 3].filter(i => i !== w[metric]));
            const order = [...others.slice(0, label), w[metric], ...others.slice(label)];
            return { q, docs: order.map(i => docs[i]), metric, answer: label };
        }
        throw new Error('makeConfigs: no configuration found');
    });
}

/** Rank the 202 page vectors for one query vector by each metric. */
function rankDocs(docs, q, metric, k = docs.length) {
    const s = docs.map((v, id) => ({ id, cos: cosOf(v, q), dot: dotN(v, q), l2: distOf(v, q) }));
    const sign = metric === 'l2' ? 1 : -1;
    return s.sort((a, b) => sign * (a[metric] - b[metric]) || a.id - b.id).slice(0, k);
}

/** The real-data numbers: MiniLM (unit length) and averaged GloVe (not). */
function prepare(wv, rag) {
    const isRel = (qi, id) => (rag.queries[qi].relevant[rag.docs[id].route] ?? 0) > 0;
    const lens = [...rag.docVectors, ...rag.queryVectors].map(norm);
    let identical = 0, identityErr = 0;
    rag.queryVectors.forEach(q => {
        const [a, b, c] = ['cos', 'dot', 'l2'].map(m => rankDocs(rag.docVectors, q, m).map(r => r.id).join());
        if (a === b && b === c) identical++;
        rag.docVectors.forEach(v => { identityErr = Math.max(identityErr, Math.abs(distOf(v, q) ** 2 - (2 - 2 * dotN(v, q)))); });
    });
    const realTop = Object.fromEntries(['cos', 'dot', 'l2'].map(m => [m, rankDocs(rag.docVectors, rag.queryVectors[REAL_QUERY], m, 5)]));

    const avg = rag.docs.map(d => wv.embedText(d.text).vector);
    const avgLens = avg.map(norm);
    const avgQueries = rag.queries.map(q => wv.embedText(q.text).vector);
    const tops = avgQueries.map(q => Object.fromEntries(['cos', 'dot', 'l2'].map(m => [m, rankDocs(avg, q, m, 5)])));
    const relevantTop5 = Object.fromEntries(['cos', 'dot', 'l2'].map(m => [m, tops.filter((t, qi) => t[m].some(r => isRel(qi, r.id))).length]));
    const dotFirst = new Map();
    tops.forEach(t => dotFirst.set(t.dot[0].id, (dotFirst.get(t.dot[0].id) ?? 0) + 1));
    const [hogId, hogCount] = [...dotFirst].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
    const dotDiffers = tops.filter(t => t.dot[0].id !== t.cos[0].id).length;
    return {
        minLen: Math.min(...lens), maxLen: Math.max(...lens), identical, identityErr, realTop,
        avgMin: Math.min(...avgLens), avgMax: Math.max(...avgLens), avgLens,
        longestId: argmax(avgLens), hogId, hogCount, dotDiffers, relevantTop5,
        unequalTop: tops[REAL_QUERY],
    };
}

const CONFIGS = makeConfigs();

function generateSteps(rag, prep) {
    const steps = [];
    const s = (act, data, explanation) => steps.push({ act, actName: ACTS[act - 1].label, ...data, explanation });
    const { q, d } = INTRO;
    const nq = norm(q), nd = norm(d);

    // Act 1 — three measures
    s(1, { kind: 'intro', part: 'cos' },
        `Three common ways to score how close a document vector d is to a query q. Cosine similarity looks only at the angle between them: here ${deg(angleDeg(q, d))}, so cos θ = ${f3(cosOf(q, d))}. Stretch d to any length and the cosine does not change.`);
    s(1, { kind: 'intro', part: 'dot' },
        `The dot product multiplies matching coordinates and adds: q · d = ${dotN(q, d)}. It equals ‖q‖ × the length of d's shadow on q's line (${f3(nq)} × ${f3(dotN(q, d) / nq)}), so it grows with alignment and with length.`);
    s(1, { kind: 'intro', part: 'l2' },
        `Euclidean distance measures how far apart the arrow tips are: ‖q − d‖ = ${f3(distOf(q, d))}. Smaller means closer. A long vector pointing the right way can still be far away.`);

    // Act 2 — which one wins?
    CONFIGS.forEach((c, i) => {
        const sc = scoresOf(c.q, c.docs);
        const m = METRICS[c.metric];
        const data = { kind: 'contest', round: i, config: c, scores: sc };
        s(2, { ...data, reveal: false },
            `Round ${i + 1} of ${CONFIGS.length}: which document has the ${m.best} ${m.name} to q? Read it off the picture.`);
        const order = rankOf(sc, c.metric);
        const w = order[0], second = order[1];
        const other = ['cos', 'dot', 'l2'].filter(x => x !== c.metric).map(x => `${METRICS[x].name} picks ${LABELS[winnerOf(sc, x)]}`).join(' and ');
        const detail = c.metric === 'cos'
            ? `${LABELS[w]} points closest to q's direction (${deg(sc[w].angle)}, cos ${f3(sc[w].cos)}; next ${LABELS[second]} at ${deg(sc[second].angle)}).`
            : c.metric === 'dot'
                ? `${LABELS[w]} casts the longest shadow along q: q · ${LABELS[w]} = ${f2(sc[w].dot)}, next ${LABELS[second]} with ${f2(sc[second].dot)}.`
                : `${LABELS[w]}'s tip is nearest q's tip: ${f2(sc[w].l2)} away, next ${LABELS[second]} at ${f2(sc[second].l2)}.`;
        s(2, { ...data, reveal: true }, `${LABELS[w]} wins. ${detail} On the same picture, ${other}.`);
    });

    // Act 3 — length matters
    const L0 = scoresOf(LENGTH_DEMO.q, LENGTH_DEMO.docs);
    const stretched = LENGTH_DEMO.docs.map((v, i) => (i === 3 ? v.map(x => x * STRETCH) : v));
    const L1 = scoresOf(LENGTH_DEMO.q, stretched);
    s(3, { kind: 'length', stretched: false },
        `Four documents. Cosine picks ${LABELS[winnerOf(L0, 'cos')]}, the dot product ${LABELS[winnerOf(L0, 'dot')]} and distance ${LABELS[winnerOf(L0, 'l2')]}. D is short and points ${deg(L0[3].angle)} away from q; its dot product is ${f2(L0[3].dot)}.`);
    s(3, { kind: 'length', stretched: true },
        `Make D ${STRETCH} times longer without turning it. Its cosine stays ${f3(L1[3].cos)}, but its dot product becomes ${f2(L1[3].dot)}${winnerOf(L1, 'dot') === 3 ? ' and wins' : ''}. Distance ${winnerOf(L1, 'l2') === winnerOf(L0, 'l2') ? 'still' : 'now'} picks ${LABELS[winnerOf(L1, 'l2')]}. The dot product rewards length, whatever the length happens to encode.`);

    // Act 4 — normalise
    const U = stretched.map(unit), uq = unit(LENGTH_DEMO.q);
    const SU = scoresOf(uq, U);
    const same = ['cos', 'dot', 'l2'].map(m => rankOf(SU, m).join()).every((r, _, a) => r === a[0]);
    s(4, { kind: 'normal' },
        `Divide every vector by its length so all of them reach the unit circle. Now the dot product is the cosine, and ‖q − d‖² = 2 − 2 cos θ, so the closest angle is also the nearest tip: all three rank ${rankOf(SU, 'cos').map(i => LABELS[i]).join(' > ')}${same ? '' : ' (they disagree)'}. The stretch on D no longer matters.`);

    // Act 5 — real embeddings
    const rt = prep.realTop;
    s(5, { kind: 'real' },
        `MiniLM's vectors are stored at length 1: across the 202 pages and 28 questions every length is between ${f4(prep.minLen)} and ${f4(prep.maxLen)}. For "${rag.queries[REAL_QUERY].text}", the three metrics give the same top 5, led by ${rag.docs[rt.cos[0].id].title}.`);
    s(5, { kind: 'realTally' },
        `Over all 28 questions the three metrics produce the identical order of all 202 pages, ${prep.identical} times out of 28. The largest gap between ‖q − d‖² and 2 − 2 q · d is ${prep.identityErr.toExponential(1)} — rounding error. With unit vectors, choosing a metric is choosing a speed, not a ranking.`);

    // Act 6 — unequal lengths
    const hog = rag.docs[prep.hogId].title;
    s(6, { kind: 'unequal' },
        `Averaged GloVe vectors are not normalised: their lengths run from ${f2(prep.avgMin)} to ${f2(prep.avgMax)}. Ranked by raw dot product, ${rag.docs[prep.unequalTop.dot[0].id].title} (length ${f2(prep.avgLens[prep.unequalTop.dot[0].id])}${prep.unequalTop.dot[0].id === prep.longestId ? ', the longest of all' : ''}) comes first for "${rag.queries[REAL_QUERY].text}"; cosine puts ${rag.docs[prep.unequalTop.cos[0].id].title} first.`);
    s(6, { kind: 'unequalTally' },
        `Over the 28 questions the dot product's first result differs from cosine's ${prep.dotDiffers} times, and ${hog} is first for ${prep.hogCount} of them. A relevant page reaches the top 5 for ${prep.relevantTop5.cos} questions by cosine, ${prep.relevantTop5.l2} by distance and ${prep.relevantTop5.dot} by dot product.`);

    // Act 7 — recap
    s(7, { kind: 'recap' },
        'Cosine compares directions, the dot product directions and lengths, Euclidean distance positions. Normalise the vectors and all three rank alike; leave lengths unequal and the dot product favours long vectors. Next: what to embed in the first place — chunks.');
    return steps;
}

function predictFor(step, next) {
    if (step.kind !== 'contest' || step.reveal || !next || next.kind !== 'contest' || next.round !== step.round) return null;
    const m = METRICS[step.config.metric];
    const w = winnerOf(step.scores, step.config.metric);
    return {
        question: `Which document has the ${m.best} ${m.name} to q?`,
        options: LABELS.map(l => `Document ${l}`),
        correct: w,
        because: step.config.metric === 'cos'
            ? 'Cosine depends only on the angle, so the arrow pointing most nearly along q wins, however long it is.'
            : step.config.metric === 'dot'
                ? 'The dot product is ‖q‖ times the shadow each arrow casts on q\'s line, so the longest shadow wins.'
                : 'Distance compares the tips, so the tip nearest q\'s tip wins, whatever the angle.',
    };
}

function formulaFor(step, rag, prep) {
    if (!step) return '';
    if (step.kind === 'intro') {
        const { q, d } = INTRO;
        if (step.part === 'cos') return String.raw`\cos\theta = \frac{q \cdot d}{\lVert q\rVert\,\lVert d\rVert} = \frac{${par(q[0])}\cdot${par(d[0])} + ${par(q[1])}\cdot${par(d[1])}}{${f3(norm(q))} \times ${f3(norm(d))}} = ${f3(cosOf(q, d))}`;
        if (step.part === 'dot') return String.raw`q \cdot d = ${par(q[0])}\cdot${par(d[0])} + ${par(q[1])}\cdot${par(d[1])} = ${dotN(q, d)} = \lVert q\rVert \cos\theta\,\lVert d\rVert = ${f3(norm(q))} \times ${f3(cosOf(q, d))} \times ${f3(norm(d))}`;
        return String.raw`\lVert q - d\rVert = \sqrt{(${q[0]} - ${par(d[0])})^2 + (${q[1]} - ${par(d[1])})^2} = ${f3(distOf(q, d))}`;
    }
    if (step.kind === 'contest') {
        const c = step.config;
        if (!step.reveal) {
            if (c.metric === 'cos') return String.raw`\cos\theta = \frac{q \cdot d}{\lVert q\rVert\,\lVert d\rVert}, \qquad q = ${pt(c.q)}`;
            if (c.metric === 'dot') return String.raw`q \cdot d = q_1 d_1 + q_2 d_2, \qquad q = ${pt(c.q)}`;
            return String.raw`\lVert q - d\rVert = \sqrt{(q_1 - d_1)^2 + (q_2 - d_2)^2}, \qquad q = ${pt(c.q)}`;
        }
        const w = winnerOf(step.scores, c.metric), d = c.docs[w], sc = step.scores[w];
        if (c.metric === 'cos') return String.raw`\cos\theta_{${LABELS[w]}} = \frac{${par(c.q[0])}\cdot${par(d[0])} + ${par(c.q[1])}\cdot${par(d[1])}}{${f3(norm(c.q))} \times ${f3(sc.len)}} = ${f3(sc.cos)}`;
        if (c.metric === 'dot') return String.raw`q \cdot ${LABELS[w]} = ${par(c.q[0])}\cdot${par(d[0])} + ${par(c.q[1])}\cdot${par(d[1])} = ${f2(sc.dot)}`;
        return String.raw`\lVert q - ${LABELS[w]}\rVert = \sqrt{(${c.q[0]} - ${par(d[0])})^2 + (${c.q[1]} - ${par(d[1])})^2} = ${f2(sc.l2)}`;
    }
    if (step.kind === 'length') {
        const v = LENGTH_DEMO.docs[3], k = step.stretched ? STRETCH : 1, q = LENGTH_DEMO.q;
        const dv = v.map(x => x * k);
        return String.raw`q \cdot D = ${par(q[0])}\cdot${par(dv[0])} + ${par(q[1])}\cdot${par(dv[1])} = ${f2(dotN(q, dv))}, \qquad \cos\theta_D = ${f3(cosOf(q, dv))}`;
    }
    if (step.kind === 'normal') {
        const uq = unit(LENGTH_DEMO.q), ud = unit(LENGTH_DEMO.docs[0]);
        const c = dotN(uq, ud);
        return String.raw`\lVert \hat q - \hat d\rVert^2 = \lVert \hat q\rVert^2 + \lVert \hat d\rVert^2 - 2\,\hat q\cdot\hat d = 2 - 2(${f4(c)}) = ${f4(2 - 2 * c)} = ${f4(distOf(uq, ud) ** 2)}`;
    }
    if (step.kind === 'real' || step.kind === 'realTally') {
        const t = prep.realTop.cos[0];
        return String.raw`\lVert q - d\rVert^2 = 2 - 2\,q\cdot d = 2 - 2(${f4(t.dot)}) = ${f4(2 - 2 * t.dot)}, \qquad \lVert q - d\rVert = ${f4(t.l2)}`;
    }
    if (step.kind === 'unequal' || step.kind === 'unequalTally') {
        const t = prep.unequalTop.dot[0];
        return String.raw`q \cdot d = \lVert q\rVert\,\lVert d\rVert\cos\theta = ${f3(t.dot / (prep.avgLens[t.id] * t.cos))} \times ${f2(prep.avgLens[t.id])} \times ${f3(t.cos)} = ${f3(t.dot)}`;
    }
    return String.raw`\hat v = \frac{v}{\lVert v\rVert} \;\Rightarrow\; \hat q\cdot\hat d = \cos\theta, \quad \lVert \hat q - \hat d\rVert^2 = 2 - 2\cos\theta`;
}

const quizQuestions = [
    {
        question: 'Two unit-length vectors have cosine similarity 0.8. What is their squared Euclidean distance?',
        options: ['0.2', '0.4', '0.8', '1.6'],
        correct: 1,
        explanation: 'For unit vectors ‖a − b‖² = ‖a‖² + ‖b‖² − 2 a · b = 2 − 2 cos θ = 2 − 1.6 = 0.4.',
    },
    {
        question: 'With averaged GloVe vectors, which are not normalised, raw dot product put one page first for 23 of 28 questions. Why that page?',
        options: [
            'Its vector is the longest, which raises the dot product',
            'It is the most relevant page on the site for most of the questions',
            'It has the most words in its description, so it matches more',
            'It appears first in the corpus',
        ],
        correct: 0,
        explanation: 'q · d = ‖q‖ ‖d‖ cos θ. When one vector is much longer than the rest, it can beat better-aligned documents. Cosine divides the length out.',
    },
    {
        question: 'When are rankings by cosine similarity, dot product and Euclidean distance guaranteed to be identical?',
        options: [
            'When every vector has length 1',
            'When the vectors have fewer than 100 dimensions',
            'When all coordinates are positive',
            'Never; they always disagree somewhere',
        ],
        correct: 0,
        explanation: 'With unit vectors the dot product equals the cosine, and the squared distance is 2 − 2 cos θ, a decreasing function of it. All 202 pages rank identically for all 28 questions on MiniLM.',
    },
];

const codeExample = `import numpy as np

q = np.array([3.0, 1.0])
d = np.array([[2.5, 1.0], [1.5, 2.5], [3.5, -0.5], [3.0, 4.5]])   # D stretched 3x

cos = d @ q / (np.linalg.norm(d, axis=1) * np.linalg.norm(q))
dot = d @ q
dist = np.linalg.norm(d - q, axis=1)
print(np.argmax(cos), np.argmax(dot), np.argmin(dist))   # 0 3 0

u, uq = d / np.linalg.norm(d, axis=1, keepdims=True), q / np.linalg.norm(q)
print(np.argsort(-(u @ uq)), np.argsort(np.linalg.norm(u - uq, axis=1)))  # [0 2 3 1] [0 2 3 1]
print(np.allclose(np.linalg.norm(u - uq, axis=1) ** 2, 2 - 2 * (u @ uq)))  # True`;

/* ── scenes ─────────────────────────────────────────────── */

const DOC_COLORS = [MATH_COLORS.a, MATH_COLORS.b, MATH_COLORS.i, MATH_COLORS.curve];
const Q_COLOR = MATH_COLORS.result;

function UnitCircle() {
    const pts = Array.from({ length: 72 }, (_, i) => [Math.cos((i * Math.PI) / 36), Math.sin((i * Math.PI) / 36)]);
    return <Polygon points={pts} fill="none" fillOpacity={0} stroke="#475569" strokeWidth={1} />;
}

/** Projection of d onto q's line, for the dot product's "shadow". */
const footOf = (q, d) => { const t = dotN(q, d) / dotN(q, q); return [q[0] * t, q[1] * t]; };

function VectorPlane({ q, docs, show = null, highlight = -1, unitCircle = false, onGrab, range = RANGE }) {
    const grab = onGrab ? (i) => (p) => onGrab(i, p) : () => undefined;
    return (
        <div className="max-w-[380px] mx-auto w-full">
            <Plane2D xRange={range} yRange={range} ariaLabel="Query and document vectors">
                {unitCircle && <UnitCircle />}
                {show === 'dot' && docs.map((d, i) => (
                    <Segment key={`p${i}`} from={d} to={footOf(q, d)} color={DOC_COLORS[i]} width={1.5} dashed opacity={0.8} />
                ))}
                {show === 'dot' && <Segment from={[0, 0]} to={q.map(x => x * 1.6)} color={Q_COLOR} width={1} dashed opacity={0.5} />}
                {show === 'l2' && docs.map((d, i) => (
                    <Segment key={`l${i}`} from={q} to={d} color={DOC_COLORS[i]} width={i === highlight ? 2.5 : 1.2} dashed opacity={0.85} />
                ))}
                {docs.map((d, i) => (
                    <Vector key={i} to={d} color={DOC_COLORS[i]} width={i === highlight ? 4.5 : 3} opacity={highlight >= 0 && i !== highlight ? 0.55 : 1}
                        onDrag={onGrab ? grab(i) : undefined} snap={0.25} ariaLabel={`Document ${LABELS[i]}`} />
                ))}
                <Vector to={q} color={Q_COLOR} width={3.5} onDrag={onGrab ? grab(-1) : undefined} snap={0.25} ariaLabel="Query q" />
                {docs.map((d, i) => <Label key={`t${i}`} at={d} color={DOC_COLORS[i]} dx={6} dy={-6} weight={700}>{LABELS[i]}</Label>)}
                <Label at={q} color={Q_COLOR} dx={6} dy={14} weight={700}>q</Label>
            </Plane2D>
        </div>
    );
}

function ScoreTable({ scores, metric, reveal, winner }) {
    const cols = [['len', '‖d‖', f2], ['angle', 'angle', deg], ['cos', 'cos', f3], ['dot', 'q · d', f2], ['l2', 'dist', f2]];
    return (
        <div className="overflow-x-auto">
            <table className="w-full text-xs font-mono">
                <thead>
                    <tr className="text-slate-500">
                        <th className="text-left font-normal py-1 pr-2">doc</th>
                        {cols.map(([k, label]) => <th key={k} className={`text-right font-normal py-1 px-1.5 ${k === metric ? 'text-pink-300' : ''}`}>{label}</th>)}
                    </tr>
                </thead>
                <tbody>
                    {scores.map((s, i) => (
                        <tr key={i} className={reveal && i === winner ? 'bg-pink-500/15' : ''}>
                            <td className="py-1 pr-2 font-bold" style={{ color: DOC_COLORS[i] }}>{LABELS[i]}</td>
                            {cols.map(([k, , fmt]) => (
                                <td key={k} className={`text-right py-1 px-1.5 ${k === metric ? 'text-pink-100' : 'text-slate-300'}`}>
                                    {reveal || k === 'len' ? fmt(s[k]) : '·'}
                                </td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

function Rankings({ scores }) {
    return (
        <div className="grid grid-cols-3 gap-2 text-xs">
            {['cos', 'dot', 'l2'].map(m => (
                <div key={m} className="bg-slate-800/50 rounded-lg p-2 text-center">
                    <p className="text-slate-500 mb-1">{METRICS[m].name}</p>
                    <p className="font-mono text-slate-100">{rankOf(scores, m).map(i => LABELS[i]).join(' > ')}</p>
                </div>
            ))}
        </div>
    );
}

function TopList({ title, list, rag, metric, lens }) {
    return (
        <div className="bg-slate-800/40 rounded-lg p-3 border border-slate-700/50 min-w-0">
            <p className="text-xs text-slate-400 mb-2">{title}</p>
            <ol className="space-y-1">
                {list.map((r, k) => (
                    <li key={r.id} className="flex items-start gap-2 text-xs">
                        <span className="text-slate-500 font-mono w-3">{k + 1}</span>
                        <span className="flex-1 min-w-0 text-slate-200">{rag.docs[r.id].title}{lens && <span className="text-slate-500"> · ‖d‖ {f2(lens[r.id])}</span>}</span>
                        <span className="font-mono text-slate-400">{metric === 'l2' ? f3(r.l2) : f3(r[metric])}</span>
                    </li>
                ))}
            </ol>
        </div>
    );
}

function Recap() {
    const cards = [
        ['Cosine: direction only', 'Divides out both lengths, so only the angle counts.'],
        ['Dot product: direction × length', 'Grows with alignment and with length; long vectors win unless lengths are equal.'],
        ['Euclidean: where the tips are', 'Smaller is closer; a long vector pointing the right way can still be far.'],
        ['Normalise and they agree', 'With unit vectors, q · d = cos θ and ‖q − d‖² = 2 − 2 cos θ: one ranking, three formulas.'],
    ];
    return (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {cards.map(([t, b]) => (
                <div key={t} className="bg-slate-800/40 rounded-lg p-4 border border-slate-700/50">
                    <p className="text-sm font-semibold text-pink-300 mb-1">{t}</p>
                    <p className="text-xs text-slate-400 leading-relaxed">{b}</p>
                </div>
            ))}
        </div>
    );
}

function VisualizationPanel({ step, rag, prep, onGrab }) {
    if (!step) return null;
    if (step.kind === 'intro') {
        const sc = scoresOf(INTRO.q, [INTRO.d]);
        return (
            <div className="space-y-3">
                <VectorPlane q={INTRO.q} docs={[INTRO.d]} show={step.part === 'cos' ? null : step.part} onGrab={(i, p) => onGrab({ q: i < 0 ? p : INTRO.q, docs: [i < 0 ? INTRO.d : p, ...LENGTH_DEMO.docs.slice(1)] })} />
                <p className="text-center text-xs font-mono text-slate-300">q = {pt(INTRO.q)} · A = {pt(INTRO.d)} · angle {deg(sc[0].angle)}</p>
            </div>
        );
    }
    if (step.kind === 'contest') {
        const c = step.config;
        const w = winnerOf(step.scores, c.metric);
        const grab = (i, p) => onGrab({ q: i < 0 ? p : c.q, docs: c.docs.map((d, k) => (k === i ? p : d)) });
        return (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-center">
                <VectorPlane q={c.q} docs={c.docs} show={step.reveal ? c.metric : null} highlight={step.reveal ? w : -1} onGrab={grab} />
                <div className="space-y-3">
                    <p className="text-sm text-slate-300">Asked: <span className="text-pink-300 font-semibold">{METRICS[c.metric].best} {METRICS[c.metric].name}</span></p>
                    <p className="text-xs font-mono text-slate-400">q = {pt(c.q)}{c.docs.map((d, i) => ` · ${LABELS[i]} = ${pt(d)}`).join('')}</p>
                    <ScoreTable scores={step.scores} metric={c.metric} reveal={step.reveal} winner={w} />
                </div>
            </div>
        );
    }
    if (step.kind === 'length' || step.kind === 'normal') {
        const docs = step.kind === 'length' && !step.stretched ? LENGTH_DEMO.docs : LENGTH_DEMO.docs.map((v, i) => (i === 3 ? v.map(x => x * STRETCH) : v));
        const isUnit = step.kind === 'normal';
        const shownQ = isUnit ? unit(LENGTH_DEMO.q) : LENGTH_DEMO.q;
        const shown = isUnit ? docs.map(unit) : docs;
        const sc = scoresOf(shownQ, shown);
        return (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-center">
                <VectorPlane q={shownQ} docs={shown} unitCircle={isUnit} range={isUnit ? [-1.25, 1.25] : RANGE}
                    onGrab={(i, p) => onGrab({ q: i < 0 ? p : LENGTH_DEMO.q, docs: docs.map((d, k) => (k === i ? p : d)) })} />
                <div className="space-y-3">
                    <ScoreTable scores={sc} metric={null} reveal winner={-1} />
                    <Rankings scores={sc} />
                </div>
            </div>
        );
    }
    if (step.kind === 'real' || step.kind === 'realTally') {
        return (
            <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <ShapeTag names={['pages', 'd']} shape={[rag.docs.length, rag.dims]} />
                    <span>MiniLM, every row length 1 · question: &ldquo;{rag.queries[REAL_QUERY].text}&rdquo;</span>
                </div>
                {step.kind === 'real' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <TopList title="cosine, highest first" list={prep.realTop.cos} rag={rag} metric="cos" />
                        <TopList title="dot product, highest first" list={prep.realTop.dot} rag={rag} metric="dot" />
                        <TopList title="distance, lowest first" list={prep.realTop.l2} rag={rag} metric="l2" />
                    </div>
                ) : (
                    <div className="grid grid-cols-2 gap-4 text-center">
                        <div className="bg-slate-800/40 rounded-xl p-4 border border-slate-700/50">
                            <p className="text-3xl font-bold text-pink-200">{prep.identical}<span className="text-base text-slate-500">/28</span></p>
                            <p className="text-xs text-slate-500">questions where all 202 ranks agree</p>
                        </div>
                        <div className="bg-slate-800/40 rounded-xl p-4 border border-slate-700/50">
                            <p className="text-3xl font-bold text-pink-200 font-mono">{prep.identityErr.toExponential(1)}</p>
                            <p className="text-xs text-slate-500">largest |‖q − d‖² − (2 − 2 q · d)|</p>
                        </div>
                    </div>
                )}
            </div>
        );
    }
    if (step.kind === 'unequal' || step.kind === 'unequalTally') {
        const t = prep.unequalTop;
        return (
            <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <ShapeTag names={['pages', 'd']} shape={[rag.docs.length, 100]} />
                    <span>averaged GloVe, lengths {f2(prep.avgMin)} to {f2(prep.avgMax)}</span>
                </div>
                {step.kind === 'unequal' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <TopList title="cosine, highest first" list={t.cos} rag={rag} metric="cos" lens={prep.avgLens} />
                        <TopList title="raw dot product, highest first" list={t.dot} rag={rag} metric="dot" lens={prep.avgLens} />
                    </div>
                ) : (
                    <div className="grid grid-cols-3 gap-3 text-center">
                        {['cos', 'l2', 'dot'].map(m => (
                            <div key={m} className="bg-slate-800/40 rounded-xl p-3 border border-slate-700/50">
                                <p className="text-2xl font-bold text-pink-200">{prep.relevantTop5[m]}<span className="text-sm text-slate-500">/28</span></p>
                                <p className="text-xs text-slate-500">relevant page in the top 5, {METRICS[m].name}</p>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        );
    }
    return <Recap />;
}

/* ── explore ────────────────────────────────────────────── */

function CoordInput({ value, onChange, label }) {
    return (
        <input type="number" step="0.25" min="-1.5" max="5" value={value} aria-label={label}
            onChange={e => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange(Math.max(-1.5, Math.min(5, v))); }}
            className="w-16 bg-slate-800 border border-slate-700 rounded px-1.5 py-1 text-xs font-mono text-slate-100" />
    );
}

function Explore({ state, setState }) {
    const [normalised, setNormalised] = useState(false);
    const [broken, setBroken] = useState(null);   // { before: D's coordinates, factor } while stretched
    const [selected, setSelected] = useState(0);
    const { q, docs } = state;
    const shownQ = normalised ? unit(q) : q;
    const shown = normalised ? docs.map(unit) : docs;
    const sc = scoresOf(shownQ, shown);
    const setDoc = (i, p) => setState(s => (i < 0 ? { ...s, q: p } : { ...s, docs: s.docs.map((d, k) => (k === i ? p : d)) }));
    const factor = Math.min(STRETCH, 4.75 / Math.max(...docs[3].map(Math.abs)));
    const stretch = () => { setBroken({ before: docs[3], factor }); setDoc(3, docs[3].map(x => Math.round(x * factor * 100) / 100)); };
    const repair = () => { if (broken) setDoc(3, broken.before); setBroken(null); };
    const d = shown[selected], s = sc[selected];

    return (
        <div className="space-y-4">
            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                    <ModeTabs modes={[['raw', 'As drawn'], ['unit', 'Normalised']]} mode={normalised ? 'unit' : 'raw'} setMode={(m) => setNormalised(m === 'unit')} accent="pink" />
                    {broken ? (
                        <button onClick={repair} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700">
                            <RotateCcw className="h-4 w-4" />Repair
                        </button>
                    ) : (
                        <button onClick={stretch} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-200 border border-amber-500/30 hover:bg-amber-500/25">
                            <Maximize2 className="h-4 w-4" />Stretch D ×{f2(factor)}
                        </button>
                    )}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                    <VectorPlane q={shownQ} docs={shown} unitCircle={normalised} range={normalised ? [-1.25, 1.25] : RANGE}
                        onGrab={normalised ? undefined : setDoc} />
                    <div className="space-y-3">
                        <div className="space-y-1.5">
                            {[[-1, 'q', q], ...docs.map((v, i) => [i, LABELS[i], v])].map(([i, label, v]) => (
                                <div key={label} className="flex items-center gap-2 text-xs">
                                    <span className="w-4 font-bold" style={{ color: i < 0 ? Q_COLOR : DOC_COLORS[i] }}>{label}</span>
                                    <CoordInput value={v[0]} label={`${label} x`} onChange={(x) => setDoc(i, [x, v[1]])} />
                                    <CoordInput value={v[1]} label={`${label} y`} onChange={(y) => setDoc(i, [v[0], y])} />
                                    {i >= 0 && (
                                        <button onClick={() => setSelected(i)} className={`ml-auto px-2 py-0.5 rounded ${selected === i ? 'bg-pink-600 text-white' : 'text-slate-400 hover:text-slate-200'}`}>show formulas</button>
                                    )}
                                </div>
                            ))}
                        </div>
                        <ScoreTable scores={sc} metric={null} reveal winner={-1} />
                        <Rankings scores={sc} />
                    </div>
                </div>
                {normalised && <p className="text-xs text-slate-500">Showing every vector divided by its length; drag in &ldquo;As drawn&rdquo; to change directions.</p>}
                {broken && (
                    <BreakNote>
                        D is now {f2(broken.factor)} times longer and points the same way. Its cosine is unchanged at {f3(sc[3].cos)}, but its dot product is {f2(sc[3].dot)}{winnerOf(sc, 'dot') === 3 ? ', the highest' : ''}. Switch to Normalised and the stretch disappears.
                    </BreakNote>
                )}
            </div>
            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-6 text-slate-100 text-sm overflow-x-auto space-y-2">
                <Tex block>{String.raw`\cos\theta_{${LABELS[selected]}} = \frac{${f2(shownQ[0])}\cdot${f2(d[0])} + ${f2(shownQ[1])}\cdot${f2(d[1])}}{${f3(norm(shownQ))} \times ${f3(s.len)}} = ${f3(s.cos)}`}</Tex>
                <Tex block>{String.raw`q\cdot ${LABELS[selected]} = ${f3(s.dot)}, \qquad \lVert q - ${LABELS[selected]}\rVert = ${f3(s.l2)}`}</Tex>
            </div>
        </div>
    );
}

export default function SimilarityMetricsPage() {
    const { data, error, retry } = useLoaded(loadAll);
    const [mode, setMode] = useState('guided');
    const [explore, setExplore] = useState({ q: LENGTH_DEMO.q, docs: LENGTH_DEMO.docs });
    const [quizState, setQuizState] = useState({ current: 0, selected: null, answered: false, score: 0, complete: false });
    const prep = useMemo(() => (data ? prepare(data.wv, data.rag) : null), [data]);
    const stepHistory = useMemo(() => (data && prep ? generateSteps(data.rag, prep) : []), [data, prep]);
    const play = useStepPlayback(stepHistory, 1700);
    const predict = usePredict(stepHistory, play.current, predictFor, play.pause);
    const step = play.step;
    // Grabbing a vector during the tour hands the picture over to Explore.
    const onGrab = (config) => { setExplore(config); setMode('explore'); play.setIsPlaying(false); };

    return (
        <div className="min-h-screen bg-slate-950">
            <PageHeader section="RAG and Vector Search" sectionHref="/rag-and-vector-search" title="Similarity Metrics" accent="pink"
                buildsOn={[['Dot Product', '/vectors/dot-product'], ['Norms and Unit Vectors', '/vectors/norms-and-unit-vectors']]}>
                Cosine similarity, dot product and Euclidean distance answer &ldquo;how close?&rdquo; differently — until every vector has length 1. Drag the vectors, then check the claim on real embeddings.
            </PageHeader>

            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-4 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <ModeTabs modes={[['guided', 'Guided tour', Compass], ['explore', 'Explore', MousePointer2]]} mode={mode}
                            setMode={(m) => { setMode(m); play.setIsPlaying(false); }} accent="pink" />
                        <SourceChip kind="real">MiniLM vectors · GloVe averages · 2D contests computed</SourceChip>
                    </div>

                    {mode === 'explore' ? <Explore state={explore} setState={setExplore} /> : error ? (
                        <LoadError what="The sentence and word vectors" error={error} onRetry={retry} accent="pink" />
                    ) : !data || !step ? (
                        <LoadingCard text="Loading MiniLM sentence vectors and GloVe word vectors (1.3 MB)…" />
                    ) : (
                        <>
                            <GuidedPlayer acts={ACTS} steps={stepHistory} play={play} predict={predict} accent="pink" minHeight="min-h-[400px]">
                                <VisualizationPanel step={step} rag={data.rag} prep={prep} onGrab={onGrab} />
                            </GuidedPlayer>
                            {predict.prompt && <PredictPrompt predict={predict} accent="pink" />}
                            <ExplanationBox text={step.explanation} predict={predict} accent="pink" />
                            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-6 text-slate-100 text-sm sm:text-base overflow-x-auto">
                                <Tex block>{formulaFor(step, data.rag, prep)}</Tex>
                            </div>
                        </>
                    )}

                    <InCode title="Three metrics, then normalised, in NumPy" code={codeExample} />
                </div>

                <aside className="space-y-4">
                    <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-5">
                        <h2 className="text-sm font-semibold text-white mb-3">Which one to use</h2>
                        <p className="text-sm text-slate-400 leading-relaxed">
                            Use the metric the embedding model was trained with. Most sentence encoders, MiniLM included, are trained with cosine and their vectors are normalised, so a vector database can rank by dot product — the cheapest of the three — and get the cosine ranking.
                        </p>
                        <p className="text-xs text-slate-500 mt-3">Some models deliberately leave length in, so that it can encode something such as popularity. Then the dot product is the intended score and normalising would throw that away.</p>
                    </div>

                    <Misconception claim="Cosine, dot product and Euclidean distance are interchangeable — pick any.">
                        <p>Only when every vector has length 1. On MiniLM&apos;s normalised vectors all three put the 202 pages in the same order for {prep ? prep.identical : 28} of 28 questions.</p>
                        <p>On averaged GloVe vectors, whose lengths vary, raw dot product puts one long page first for {prep ? prep.hogCount : 23} of the 28 questions, and a relevant page reaches its top 5 for {prep ? prep.relevantTop5.dot : 2} of them, against {prep ? prep.relevantTop5.cos : 15} by cosine.</p>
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
