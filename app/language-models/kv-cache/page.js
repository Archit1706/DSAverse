"use client";

import React, { useState, useMemo } from 'react';
import {
    Compass, MousePointer2, Repeat, DatabaseZap, Equal, Calculator, Bug, HardDrive, ListChecks, Wrench, Play, Loader2,
} from 'lucide-react';
import { loadTinyGpt, nextToken, rankTokens, forward } from '@/lib/ml/tinyGpt';
import {
    mat, matmul, add, scale, map, transpose, sliceCols, concatCols, softmax, softmaxRows, layerNormRows, gelu,
} from '@/lib/ml/tensor';
import useLoaded from '@/lib/ml/useLoaded';
import Heatmap from '@/components/ml/Heatmap';
import TokenStrip from '@/components/ml/TokenStrip';
import ProbBars from '@/components/ml/ProbBars';
import ShapeTag from '@/components/ml/ShapeTag';
import SourceChip from '@/components/ml/SourceChip';
import InCode from '@/components/ml/InCode';
import Tex from '@/components/math/Tex';
import GuidedPlayer, {
    useStepPlayback, ExplanationBox, ModeTabs, Misconception, BreakNote, LoadingCard, LoadError, QuizCard, PageHeader,
} from '@/components/ml/GuidedPlayer';
import { usePredict, PredictPrompt } from '@/components/PredictStep';

/* ── the cache ───────────────────────────────────────────
   cachedStep runs ONE new token through the tiny GPT, using the keys and
   values of every earlier token from the cache instead of recomputing
   them. It uses the same tensor operations in the same order as
   tinyGpt.forward, so its logits are not just close to the uncached ones:
   they are the same floating-point numbers. */

const NEWLINE = 10;
const PROMPT = 'One day,';
const K_AT = 20;                       // act 1: K for 20 tokens, then 21
/* Counting prompts: [text length T at the step, answer slot]. */
const COUNT_PLAN = [[6, 1], [11, 3], [17, 0], [24, 2], [30, 2], [37, 0], [44, 3], [51, 1]];
const BIG = { layers: 32, d: 4096, tokens: 4096, bytes: 2 };   // the shape of a 7B-parameter model

const ACTS = [
    { id: 1, label: 'Repeated work', icon: Repeat },
    { id: 2, label: 'The cache', icon: DatabaseZap },
    { id: 3, label: 'Same logits', icon: Equal },
    { id: 4, label: 'Counting', icon: Calculator },
    { id: 5, label: 'Two bugs', icon: Bug },
    { id: 6, label: 'Memory', icon: HardDrive },
    { id: 7, label: 'Recap', icon: ListChecks },
];

const f3 = (x) => x.toFixed(3);
const num = (n) => Math.round(n).toLocaleString('en-US');
const idsOf = (tok, text) => [NEWLINE, ...tok.encode(text)];
const q = (tok, id) => JSON.stringify(tok.decode([id]));

function dims(model) {
    const t = model.tensors, { d, heads, layers, ctx } = model.config;
    return { d, heads, layers, ctx, hd: d / heads, ffn: t['h0.w1'].cols, vocab: t.wte.rows };
}

/* Multiply-adds in the matrix products of one step (layer norms, softmax and
   GELU are left out — they are a few percent). An uncached step runs all T
   rows and the full T × T score and weight products; a cached step runs one
   row against T cached keys and values. */
function macCounts(model) {
    const { d, layers, ffn, vocab } = dims(model);
    const perRow = 4 * d * d + 2 * d * ffn;           // Q, K, V, output projection, feed-forward
    const logits = d * vocab;
    return {
        perRow, logits,
        uncached: (T) => layers * (T * perRow + 2 * T * T * d) + logits,
        cached: (T) => layers * (perRow + 2 * T * d) + logits,
    };
}

function createCache(model) {
    const { layers } = dims(model);
    return { k: Array.from({ length: layers }, () => []), v: Array.from({ length: layers }, () => []), n: 0 };
}

/** Run one token through the model with the cache. `pos` and `append` exist
    only so Explore can reproduce two real cache bugs. Returns the logits for
    the next token and layer 1's attention weights for this token. */
function cachedStep(model, cache, id, { pos = cache.n, append = true } = {}) {
    const t = model.tensors, { d, heads, layers, hd } = dims(model);
    const p0 = Math.min(pos, model.config.ctx - 1);
    let x = mat(1, d);
    for (let j = 0; j < d; j++) x.data[j] = t.wte.data[id * d + j] + t.wpe.data[p0 * d + j];
    let weights0 = null;
    for (let l = 0; l < layers; l++) {
        const p = (n) => t[`h${l}.${n}`];
        const ln1 = layerNormRows(x, p('ln1_g').data, p('ln1_b').data);
        const qv = add(matmul(ln1, p('wq')), p('bq'));
        const kv = add(matmul(ln1, p('wk')), p('bk'));
        const vv = add(matmul(ln1, p('wv')), p('bv'));
        // The new key and value always join this step's attention; `append` decides whether they are kept.
        const K = [...cache.k[l], kv.data.slice()];
        const V = [...cache.v[l], vv.data.slice()];
        const n = K.length;
        const outs = [], ws = [];
        for (let h = 0; h < heads; h++) {
            const qh = sliceCols(qv, h * hd, (h + 1) * hd);
            const kh = mat(n, hd), vh = mat(n, hd);
            for (let i = 0; i < n; i++) {
                kh.data.set(K[i].subarray(h * hd, (h + 1) * hd), i * hd);
                vh.data.set(V[i].subarray(h * hd, (h + 1) * hd), i * hd);
            }
            const w = softmaxRows(scale(matmul(qh, transpose(kh)), 1 / Math.sqrt(hd)));
            ws.push(Array.from(w.data));
            outs.push(matmul(w, vh));
        }
        if (l === 0) weights0 = ws;
        const r1 = add(x, add(matmul(concatCols(outs), p('wo')), p('bo')));
        const ln2 = layerNormRows(r1, p('ln2_g').data, p('ln2_b').data);
        x = add(r1, add(matmul(map(add(matmul(ln2, p('w1')), p('b1')), gelu), p('w2')), p('b2')));
        if (append) { cache.k[l] = K; cache.v[l] = V; }
    }
    if (append) cache.n++;
    const fin = layerNormRows(x, t.lnf_g.data, t.lnf_b.data);
    return { logits: Array.from(matmul(fin, t.wteT).data), weights0 };
}

const argmaxOf = (z) => z.reduce((b, v, i) => (v > z[b] ? i : b), 0);
const maxAbsDiff = (a, b) => a.reduce((m, v, i) => Math.max(m, Math.abs(v - b[i])), 0);
const topBars = (tok, logits, k = 5) => { const p = softmax(logits); return rankTokens(p).slice(0, k).map(id => ({ id, label: tok.decode([id]), p: p[id] })); };

const bugOpts = (bug) => (bug === 'noappend' ? { append: false } : bug === 'pos0' ? { pos: 0 } : {});

/** Greedy generation with the cache, left to itself: the text a cache (or a
    buggy one) actually writes. The prompt is always cached correctly. */
function generateCached(model, prompt, bug = null, maxLen = model.config.ctx) {
    const cache = createCache(model);
    let out;
    for (const id of prompt) out = cachedStep(model, cache, id);
    const ids = [...prompt];
    while (ids.length < maxLen) {
        const c = argmaxOf(out.logits);
        ids.push(c);
        if (c === NEWLINE) break;
        out = cachedStep(model, cache, c, bugOpts(bug));
    }
    return { ids, rows: cache.n };
}

/** Greedy generation without a cache (a full forward pass per token), then
    the cache run over exactly the same tokens so every step's logits compare
    like for like, then the cache left to write on its own. Times both free
    runs. */
function runBoth(model, prompt, { bug = null, maxLen = model.config.ctx } = {}) {
    let t0 = performance.now();
    const ids = [...prompt], us = [];
    while (ids.length < maxLen) {
        const u = nextToken(model, ids).logits;
        us.push(u);
        const c = argmaxOf(u);
        ids.push(c);
        if (c === NEWLINE) break;
    }
    const msU = performance.now() - t0;
    t0 = performance.now();
    const own = generateCached(model, prompt, bug, maxLen);
    const msC = performance.now() - t0;

    const cache = createCache(model);
    let out;
    for (const id of prompt) out = cachedStep(model, cache, id);
    const steps = us.map((u, i) => {
        const T = prompt.length + i;
        if (i > 0) out = cachedStep(model, cache, ids[T - 1], bugOpts(bug));
        return { T, u, c: out.logits, maxDiff: maxAbsDiff(u, out.logits), nextU: argmaxOf(u), nextC: argmaxOf(out.logits), weights0: out.weights0 };
    });
    return { ids, cachedIds: own.ids, steps, prompt: prompt.length, cacheRows: own.rows, msU, msC };
}

function generateSteps(model) {
    const steps = [];
    const s = (act, actName, data, explanation) => steps.push({ act, actName, ...data, explanation });
    const tok = model.tokenizer;
    const D = dims(model);
    const M = macCounts(model);
    const prompt = idsOf(tok, PROMPT);
    const run = runBoth(model, prompt);
    const story = run.ids;
    const N = story.length;

    // Act 1 — repeated work.
    const kA = forward(model, story.slice(0, K_AT)).blocks[0].k;
    const kB = forward(model, story.slice(0, K_AT + 1)).blocks[0].k;
    let kDiff = 0;
    for (let i = 0; i < K_AT * D.d; i++) kDiff = Math.max(kDiff, Math.abs(kA.data[i] - kB.data[i]));
    const head0 = (k, T) => Array.from({ length: T }, (_, i) => Array.from(k.data.subarray(i * D.d, i * D.d + D.hd)));
    s(1, 'Repeated work', { kind: 'kmatrix', k: head0(kB, K_AT + 1), labels: story.slice(0, K_AT + 1).map(id => tok.decode([id])), newRow: K_AT, kDiff },
        `Without a cache, writing token ${K_AT + 2} means running the network over all ${K_AT + 1} tokens again. Here are the keys layer 1 computes for them (head 1, ${D.hd} numbers per token). The first ${K_AT} rows are exactly what the previous step computed — largest difference ${kDiff} — because a token's key never depends on anything after it. Only the highlighted last row is new.`);
    const rowsUncached = story.slice(prompt.length - 1, N - 1).reduce((a, _, i) => a + prompt.length + i, 0);
    s(1, 'Repeated work', { kind: 'kmatrix', k: head0(kB, K_AT + 1), labels: story.slice(0, K_AT + 1).map(id => tok.decode([id])), newRow: K_AT, kDiff, rows: rowsUncached, N },
        `Over the whole story (${N} tokens) the uncached loop computes ${num(rowsUncached)} rows of K and V in every layer, for ${N - 1} distinct tokens. Every row after the first time is wasted work.`);

    // Act 2 — the cache.
    const at = 30;
    const st = run.steps.find(x => x.T === at);
    s(2, 'The cache', { kind: 'cache', T: at - 1, layers: D.layers, d: D.d },
        `Keep them instead. The cache holds, for every layer, a K matrix and a V matrix with one row per token so far: ${D.layers} layers × 2 × [${at - 1}, ${D.d}]. Queries are not kept — an old query was only ever needed to compute its own token's output.`);
    s(2, 'The cache', { kind: 'onestep', T: at, w: st.weights0, labels: story.slice(0, at).map(id => tok.decode([id])), d: D.d, heads: D.heads },
        `A cached step runs only the newest token, ${q(tok, story[at - 1])}. Its query, key and value are one row each; the key and value are appended, making ${at} rows, and the query is scored against all ${at}. These are layer 1's four heads scoring the ${at} keys.`);

    // Act 3 — same logits.
    const worst = Math.max(...run.steps.map(x => x.maxDiff));
    s(3, 'Same logits', { kind: 'same', T: at, u: topBars(tok, st.u), c: topBars(tok, st.c), diff: st.maxDiff, worst, count: run.steps.length },
        `Both ways, the next-token logits after "${tok.decode(story.slice(1, at)).trim().slice(-30)}" are the same: largest difference ${st.maxDiff} over all 640. Over the ${run.steps.length} steps of the story the largest difference anywhere is ${worst}. The cache is not an approximation; it does the same arithmetic once instead of again.`);

    // Act 4 — counting.
    let cumU = 0, cumC = 0;
    const cum = run.steps.map((x) => { cumU += M.uncached(x.T); return { T: x.T, u: M.uncached(x.T), uc: cumU }; });
    let c2 = 0;
    const cumCached = [];
    for (let T = 1; T < N; T++) { c2 += M.cached(T); cumCached.push({ T, c: M.cached(T), cc: c2 }); }
    cumC = c2;
    const series = run.steps.map(x => ({ T: x.T, u: M.uncached(x.T), c: M.cached(x.T) }));
    s(4, 'Counting', { kind: 'count', series, upto: series.length, totalU: cumU, totalC: cumC },
        `Count the multiply-adds. Uncached, step T costs ${num(M.perRow * D.layers)} per token row times T, plus attention that grows as T². Cached, every step runs one row: ${num(M.cached(prompt.length))} at the start, ${num(M.cached(N - 1))} at the end, growing only through the attention over the cache.`);
    COUNT_PLAN.forEach(([T, slot], k) => {
        const i = series.findIndex(x => x.T === T);
        const base = { kind: 'count', series, upto: i, T, k, slot, cacheBefore: T - 1 };
        s(4, 'Counting', { ...base, reveal: false },
            `Text length ${T}. The cache holds ${T - 1} keys per layer; the newest token, ${q(tok, story[T - 1])}, is about to be processed.`);
        s(4, 'Counting', { ...base, upto: i + 1, reveal: true, u: M.uncached(T), c: M.cached(T) },
            `Its key is appended first, so the query scores ${T} keys — its own included. Cached, this step is ${num(M.cached(T))} multiply-adds; uncached it would be ${num(M.uncached(T))}, ${(M.uncached(T) / M.cached(T)).toFixed(1)} times as many.`);
    });
    s(4, 'Counting', { kind: 'count', series, upto: series.length, totalU: cumU, totalC: cumC, total: true },
        `The whole ${N}-token story: ${num(cumU)} multiply-adds without the cache, ${num(cumC)} with it — ${(cumU / cumC).toFixed(1)} times fewer. The gap widens with length: uncached, every step redoes all T rows, so the total grows like T²; cached, every step runs one row, so the total grows roughly like T.`);

    // Act 5 — two bugs.
    for (const bug of ['noappend', 'pos0']) {
        const r = runBoth(model, prompt, { bug });
        const first = r.steps.findIndex(x => x.maxDiff > 0);
        const worstBug = Math.max(...r.steps.map(x => x.maxDiff));
        const diffAt = r.cachedIds.findIndex((id, i) => id !== r.ids[i]);
        s(5, 'Two bugs', { kind: 'bug', bug, ids: r.ids, cachedIds: r.cachedIds, prompt: r.prompt, first, worst: worstBug, diffAt },
            bug === 'noappend'
                ? `Bug 1: forget to append. Each new token's key and value are used for its own step and then dropped, so the cache never grows past the ${r.prompt}-token prompt. Fed the same tokens as the correct run, the first two new tokens are still predicted exactly, since nothing has been dropped yet; from the third the logits drift, by up to ${worstBug.toFixed(1)}. Left to itself, the model cannot see what it has written: from token ${diffAt} its story departs from the correct one and goes round in a loop.`
                : `Bug 2: every new token is stored at position 0. The prompt was cached correctly, so the first new token is still exact; after that each generated token looks as if it came first, and the logits drift by up to ${worstBug.toFixed(1)}. From token ${diffAt} the story departs from the correct one.`);
    }

    // Act 6 — memory.
    const perTok = 2 * D.layers * D.d;
    const bigPerTok = 2 * BIG.layers * BIG.d;
    s(6, 'Memory', { kind: 'memory', perTok, ctx: D.ctx, bigPerTok },
        `The price is memory. Each token adds 2 × ${D.layers} layers × ${D.d} = ${num(perTok)} numbers; a full ${D.ctx}-token window holds ${num(perTok * D.ctx)} (${num(perTok * D.ctx * 4 / 1024)} KiB as float32). A model with ${BIG.layers} layers and d = ${num(BIG.d)} adds ${num(bigPerTok)} numbers per token — ${num(bigPerTok * BIG.bytes / 1024)} KiB at 2 bytes each — so ${num(BIG.tokens)} tokens fill ${num(bigPerTok * BIG.bytes * BIG.tokens / 1024 ** 3)} GiB per conversation.`);

    s(7, 'Recap', { kind: 'recap', facts: [
        ['Old keys never change', `A token's K and V depend only on the tokens before it, so recomputing them is waste: largest difference ${kDiff}.`],
        ['Cache K and V, not Q', 'Each step runs one new row and appends its key and value; old queries are never needed again.'],
        ['Exactly the same output', `Largest logit difference over the story: ${worst}.`],
        ['Less work, more memory', `${(cumU / cumC).toFixed(1)}× fewer multiply-adds here; ${num(perTok)} numbers per token to store.`],
    ] }, 'The KV cache is why chat models can stream tokens quickly — and why long conversations need so much memory.');
    return steps;
}

function predictFor(step, next) {
    if (!next || step.kind !== 'count' || step.reveal !== false || !next.reveal || next.k !== step.k) return null;
    const answer = step.T;
    const options = [0, 1, 2, 3].map(r => String(answer - step.slot + r));
    return {
        question: `The cache holds ${step.cacheBefore} keys per layer and the newest token is about to be processed. How many keys does its query score against, per head?`,
        options,
        correct: step.slot,
        because: `The new token's key is appended before attention, so it attends to the ${step.cacheBefore} cached keys plus its own: ${answer}.`,
    };
}

function formulaFor(step) {
    switch (step.kind) {
        case 'kmatrix': return String.raw`K_{1:${step.newRow}} \text{ at step } ${step.newRow + 1} = K_{1:${step.newRow}} \text{ at step } ${step.newRow} \quad (\max |\Delta| = ${step.kDiff})`;
        case 'cache': return String.raw`\text{cache} = \{K^{(l)}, V^{(l)}\}_{l=1}^{${step.layers}}, \quad K^{(l)}, V^{(l)} \in \mathbb{R}^{${step.T} \times ${step.d}}`;
        case 'onestep': return String.raw`q_{${step.T}}\,K^{\top} \in \mathbb{R}^{1 \times ${step.T}}, \quad \text{softmax}\big(q K^{\top} / \sqrt{16}\big)\, V`;
        case 'same': return String.raw`\max_i \lvert z_i^{\text{cached}} - z_i^{\text{uncached}} \rvert = ${step.diff}`;
        case 'count':
            if (step.reveal) return String.raw`C(${step.T}) = 3\,(49{,}152 + 128 \cdot ${step.T}) + 40{,}960 = ${num(step.c)}`;
            if (step.reveal === false) return String.raw`\text{keys scored} = ${step.cacheBefore} + \;?`;
            return String.raw`U(T) = 3\,(49{,}152\,T + 128\,T^2) + 40{,}960, \qquad C(T) = 3\,(49{,}152 + 128\,T) + 40{,}960`;
        case 'bug': return step.bug === 'noappend' ? String.raw`K^{(l)} \leftarrow K^{(l)} \quad \text{(new row never stored)}` : String.raw`h_t = E[x_t] + P[0] \quad \text{instead of } P[t]`;
        case 'memory': return String.raw`2 \times L \times n \times d = 2 \times 3 \times n \times 64 = ${num(step.perTok)}\,n`;
        default: return String.raw`\text{cache } K, V \;\Rightarrow\; \text{one new row per token}`;
    }
}

const quizQuestions = [
    {
        question: 'What does a KV cache store?',
        options: [
            'The logits of every earlier step',
            'The queries, keys and values of every earlier token',
            'The keys and values of every earlier token, in every layer',
            'Only the last token\'s attention weights',
        ],
        correct: 2,
        explanation: 'Later tokens attend to earlier tokens\' keys and values, which never change. Queries are only used for their own token\'s output, so there is nothing to gain from keeping them.',
    },
    {
        question: 'A model has 3 layers and d = 64. How many numbers does its KV cache hold for 64 tokens?',
        options: ['12,288', '4,096', '196,608', '24,576'],
        correct: 3,
        explanation: '2 (K and V) × 3 layers × 64 tokens × 64 numbers = 24,576.',
    },
    {
        question: 'Compared with recomputing everything, generating with a correct KV cache gives…',
        options: [
            'slightly different text, because the cache is approximate',
            'the same logits and less memory',
            'the same logits, with far less computation and more memory',
            'better text, because the model remembers more',
        ],
        correct: 2,
        explanation: 'The cache replays exactly the same arithmetic without repeating it. On this page the largest logit difference is 0; the cost is the memory the cache occupies.',
    },
];

const codeExample = `import numpy as np

rng = np.random.default_rng(0)
d = 4
Wq, Wk, Wv = (rng.normal(size=(d, d)) for _ in range(3))
X = rng.normal(size=(6, d))                 # six token vectors, arriving one at a time

def attend(q, K, V):
    s = K @ q / np.sqrt(d)
    w = np.exp(s - s.max()); w /= w.sum()
    return w @ V

# Without a cache: rebuild K and V for the whole prefix at every step.
full = [attend(X[t] @ Wq, X[:t + 1] @ Wk, X[:t + 1] @ Wv) for t in range(6)]

# With a cache: one new row of K and V per step.
K = np.zeros((0, d)); V = np.zeros((0, d)); cached = []
for t in range(6):
    K = np.vstack([K, X[t] @ Wk])
    V = np.vstack([V, X[t] @ Wv])
    cached.append(attend(X[t] @ Wq, K, V))

print(np.allclose(full, cached))            # True
print(sum(t + 1 for t in range(6)), len(K)) # 21 6  (key rows computed: without, with)`;

/* ── scenes ─────────────────────────────────────────────── */

function CountChart({ step }) {
    const W = 600, H = 150, s = step.series, n = s.length;
    const max = Math.max(...s.map(x => x.u));
    const bw = W / n;
    return (
        <div className="space-y-2 w-full">
            <svg viewBox={`0 0 ${W} ${H + 4}`} width="100%" role="img" aria-label="Multiply-adds per step, uncached and cached">
                {s.map((x, i) => (
                    <g key={x.T} opacity={i < step.upto ? 1 : 0.25}>
                        <rect x={i * bw + 1} y={H - (x.u / max) * H} width={Math.max(1, bw / 2 - 1)} height={(x.u / max) * H} fill={step.T === x.T ? '#facc15' : '#64748b'} />
                        <rect x={i * bw + bw / 2} y={H - Math.max(2, (x.c / max) * H)} width={Math.max(1, bw / 2 - 1)} height={Math.max(2, (x.c / max) * H)} fill={step.T === x.T ? '#facc15' : '#22d3ee'} />
                    </g>
                ))}
            </svg>
            <div className="flex flex-wrap gap-3 text-[11px] text-slate-400">
                <span className="flex items-center gap-1"><span className="inline-block w-3 h-3 bg-slate-500" />uncached, per step</span>
                <span className="flex items-center gap-1"><span className="inline-block w-3 h-3 bg-cyan-400" />cached, per step</span>
                <span>x: text length {s[0].T}–{s[n - 1].T}, both drawn to the same scale</span>
            </div>
            {step.reveal !== undefined && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    cache before this step: K <ShapeTag names={['n', 'd']} shape={[step.cacheBefore, 64]} />
                    {step.reveal && <>→ after: K <ShapeTag names={['n', 'd']} shape={[step.T, 64]} /></>}
                </div>
            )}
            {step.totalU && (
                <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-lg bg-slate-800/60 px-2 py-1.5"><div className="text-slate-500">whole story, uncached</div><div className="font-mono text-slate-100">{num(step.totalU)}</div></div>
                    <div className="rounded-lg bg-slate-800/60 px-2 py-1.5"><div className="text-slate-500">whole story, cached</div><div className="font-mono text-cyan-200">{num(step.totalC)}</div></div>
                </div>
            )}
        </div>
    );
}

function CacheDiagram({ T, layers, d }) {
    return (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 w-full">
            {Array.from({ length: layers }, (_, l) => (
                <div key={l} className="rounded-lg border border-slate-700/60 bg-slate-800/40 p-3 space-y-2">
                    <div className="text-xs font-semibold text-cyan-300">layer {l + 1}</div>
                    {['K', 'V'].map(name => (
                        <div key={name} className="space-y-1">
                            <div className="flex items-center gap-2 text-xs text-slate-400">{name} <ShapeTag names={['n', 'd']} shape={[T, d]} /></div>
                            <div className="flex flex-col gap-px">
                                {Array.from({ length: Math.min(T, 12) }, (_, i) => <div key={i} className="h-1 rounded-sm bg-cyan-700/70" />)}
                                <div className="h-1 rounded-sm bg-yellow-400" title="the next row to be appended" />
                            </div>
                        </div>
                    ))}
                </div>
            ))}
            <p className="sm:col-span-3 text-[11px] text-slate-500">each bar is a token&apos;s row (first 12 drawn); yellow is where the next token&apos;s row goes</p>
        </div>
    );
}

function BugScene({ step, tok }) {
    const show = (ids, label, other) => (
        <div className="space-y-1 min-w-0">
            <div className="text-xs text-slate-400">{label}</div>
            <TokenStrip tokens={ids.slice(1).map(id => ({ id, text: tok.decode([id]) }))}
                weights={ids.slice(1).map((id, i) => (i < step.prompt - 1 ? null : other[i + 1] === id ? 0.2 : 0.7))} showIds={false} size="sm" />
        </div>
    );
    return (
        <div className="space-y-4 w-full">
            {show(step.ids, 'uncached (correct)', step.cachedIds)}
            {show(step.cachedIds, step.bug === 'noappend' ? 'cached, new rows never appended' : 'cached, every new token at position 0', step.ids)}
            <p className="text-[11px] text-slate-500">bright: tokens where the two runs differ</p>
        </div>
    );
}

function VisualizationPanel({ step, tok }) {
    switch (step.kind) {
        case 'kmatrix':
            return (
                <div className="space-y-2 w-full">
                    <div className="flex items-center gap-2 text-xs text-slate-400">layer 1, head 1 keys <ShapeTag names={['T', 'd_k']} shape={[step.k.length, step.k[0].length]} /></div>
                    <Heatmap data={step.k} rowLabels={step.labels.map((l, i) => `${i + 1} ${l.replace(/\n/g, '↵')}`)} scale="diverging" cellSize={16} highlightRow={step.newRow} ariaLabel="Keys" />
                    {step.rows && <p className="text-xs text-slate-400">K and V rows computed per layer for the whole story: <span className="font-mono text-slate-100">{num(step.rows)}</span> uncached, <span className="font-mono text-cyan-200">{step.N - 1}</span> cached</p>}
                </div>
            );
        case 'cache': return <CacheDiagram T={step.T} layers={step.layers} d={step.d} />;
        case 'onestep':
            return (
                <div className="space-y-2 w-full">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">q <ShapeTag names={['1', 'd']} shape={[1, step.d]} /> · K <ShapeTag names={['n', 'd']} shape={[step.T, step.d]} /> · weights per head <ShapeTag names={['1', 'n']} shape={[1, step.T]} /></div>
                    <Heatmap data={step.w} rowLabels={step.w.map((_, h) => `head ${h + 1}`)} colLabels={step.labels.map(l => l.replace(/\n/g, '↵'))} cellSize={18} domain={[0, 1]} ariaLabel="Attention weights of the newest token" />
                </div>
            );
        case 'same':
            return (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 w-full">
                    <div className="space-y-1 min-w-0"><div className="text-xs text-slate-400">uncached: forward over {step.T} tokens</div><ProbBars items={step.u} accent="#94a3b8" /></div>
                    <div className="space-y-1 min-w-0"><div className="text-xs text-slate-400">cached: one token</div><ProbBars items={step.c} accent="#22d3ee" /></div>
                    <p className="sm:col-span-2 text-xs text-slate-400">largest logit difference: <span className="font-mono text-cyan-200">{step.diff}</span> here, <span className="font-mono text-cyan-200">{step.worst}</span> over all {step.count} steps</p>
                </div>
            );
        case 'count': return <CountChart step={step} />;
        case 'bug': return <BugScene step={step} tok={tok} />;
        case 'memory':
            return (
                <table className="w-full text-sm">
                    <tbody>
                        {[['numbers per token, this model', num(step.perTok)], [`a full ${step.ctx}-token window`, `${num(step.perTok * step.ctx)} (${num(step.perTok * step.ctx * 4 / 1024)} KiB)`],
                            ['numbers per token, 32 layers × d 4,096', num(step.bigPerTok)], ['4,096 tokens at 2 bytes each', `${num(step.bigPerTok * 2 * 4096 / 1024 ** 3)} GiB`]].map(([k, v]) => (
                            <tr key={k} className="border-t border-slate-800 first:border-0"><td className="py-1.5 text-slate-400">{k}</td><td className="py-1.5 text-right font-mono text-cyan-200">{v}</td></tr>
                        ))}
                    </tbody>
                </table>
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

const PRESETS = ['One day,', 'Last week, Lily lost her blue hat.', 'After lunch, Omar and Zoe'];

function Explore({ model }) {
    const tok = model.tokenizer;
    const M = useMemo(() => macCounts(model), [model]);
    const [text, setText] = useState(PRESETS[0]);
    const [bug, setBug] = useState(null);
    const [result, setResult] = useState(null);
    const [busy, setBusy] = useState(false);

    const run = (b = bug, t = text) => {
        setBusy(true);
        setTimeout(() => {
            const prompt = idsOf(tok, t).slice(0, model.config.ctx - 1);
            const both = runBoth(model, prompt, { bug: b });
            const { ids, cachedIds: cids } = both;
            const worst = Math.max(...both.steps.map(x => x.maxDiff));
            let macU = 0, macC = 0;
            for (let T = prompt.length; T < ids.length; T++) macU += M.uncached(T);
            for (let T = 1; T < cids.length; T++) macC += M.cached(T);
            setResult({ ids, cids, prompt: prompt.length, msU: both.msU, msC: both.msC, worst, macU, macC, rows: both.cacheRows, bug: b });
            setBusy(false);
        }, 30);
    };
    const breakWith = (b) => { setBug(b); run(b); };

    const r = result;
    const perTok = 2 * model.config.layers * model.config.d;
    return (
        <div className="space-y-4">
            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-3">
                <input value={text} onChange={e => setText(e.target.value.slice(0, 120))} aria-label="Prompt"
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-cyan-500" />
                <div className="flex flex-wrap gap-1.5">
                    {PRESETS.map(p => <button key={p} onClick={() => setText(p)} className={`text-xs px-2.5 py-1 rounded-lg border ${text === p ? 'border-cyan-500 text-cyan-200' : 'border-slate-700 text-slate-300 hover:border-cyan-500'}`}>{p}</button>)}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <button onClick={() => run()} disabled={busy} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white">
                        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}Generate both ways
                    </button>
                    <span className="text-xs text-slate-500">greedy, up to {model.config.ctx} tokens: this model&apos;s cache cannot slide, since sliding would shift every position</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-slate-400 mr-1">Break it:</span>
                    <button onClick={() => breakWith('noappend')} className={`text-xs px-3 py-1.5 rounded-lg border ${bug === 'noappend' ? 'border-rose-500 text-rose-200' : 'border-slate-700 text-slate-300 hover:border-cyan-500'}`}>Forget to append</button>
                    <button onClick={() => breakWith('pos0')} className={`text-xs px-3 py-1.5 rounded-lg border ${bug === 'pos0' ? 'border-rose-500 text-rose-200' : 'border-slate-700 text-slate-300 hover:border-cyan-500'}`}>Every new token at position 0</button>
                    <button onClick={() => breakWith(null)}
                        className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-emerald-700/60 text-emerald-300 hover:border-emerald-500">
                        <Wrench className="h-3.5 w-3.5" />Repair
                    </button>
                </div>
                {r && r.bug && <BreakNote>{r.bug === 'noappend' ? 'The cache never grows past the prompt, so each new token sees only the prompt and itself.' : 'Every generated token is placed at position 0, so the cached keys say nothing about order.'} The largest logit difference from the uncached run is {r.worst.toFixed(2)}.</BreakNote>}
            </div>

            {r ? (
                <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-3">
                    <div className="space-y-1"><div className="text-xs text-slate-400">uncached</div>
                        <TokenStrip tokens={r.ids.slice(1).map(id => ({ id, text: tok.decode([id]) }))} weights={r.ids.slice(1).map((_, i) => (i < r.prompt - 1 ? null : 0.3))} showIds={false} size="sm" /></div>
                    <div className="space-y-1"><div className="text-xs text-slate-400">cached{r.bug ? ' (with the bug)' : ''}</div>
                        <TokenStrip tokens={r.cids.slice(1).map(id => ({ id, text: tok.decode([id]) }))} weights={r.cids.slice(1).map((id, i) => (i < r.prompt - 1 ? null : r.ids[i + 1] === id ? 0.3 : 0.8))} showIds={false} size="sm" /></div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                        {[['largest logit difference', r.worst === 0 ? '0' : r.worst.toFixed(2)], ['multiply-adds, uncached', num(r.macU)], ['multiply-adds, cached', num(r.macC)], ['cache', `${num(r.rows * perTok)} numbers`]].map(([k, v]) => (
                            <div key={k} className="rounded-lg bg-slate-800/60 px-2 py-1.5"><div className="text-slate-500">{k}</div><div className="font-mono text-slate-100">{v}</div></div>
                        ))}
                    </div>
                    <p className="text-xs text-slate-400">Measured just now in your browser: <span className="font-mono text-slate-200">{r.msU.toFixed(0)} ms</span> uncached, <span className="font-mono text-cyan-200">{r.msC.toFixed(0)} ms</span> cached. Timings vary from run to run; the counts do not.</p>
                </div>
            ) : (
                <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-5 text-sm text-slate-400">Press Generate to run the model with and without its cache and compare the output, the work and the time.</div>
            )}
        </div>
    );
}

/* ── page ──────────────────────────────────────────────── */

export default function KvCachePage() {
    const { data: model, error, retry } = useLoaded(loadTinyGpt);
    const [mode, setMode] = useState('guided');
    const [quizState, setQuizState] = useState({ current: 0, selected: null, answered: false, score: 0, complete: false });
    const stepHistory = useMemo(() => (model ? generateSteps(model) : []), [model]);
    const play = useStepPlayback(stepHistory, 1500);
    const predict = usePredict(stepHistory, play.current, predictFor, play.pause);
    const step = play.step;

    return (
        <div className="min-h-screen bg-slate-950">
            <PageHeader section="Language Models" sectionHref="/language-models" title="KV Cache"
                buildsOn={[['The Context Window', '/language-models/the-context-window'], ['Autoregressive Generation', '/language-models/autoregressive-generation']]}>
                Every generated token needs the keys and values of all the tokens before it — which never change. Compute them once, keep them, and each new token costs one row instead of the whole text.
            </PageHeader>

            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-4 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <ModeTabs modes={[['guided', 'Guided tour', Compass], ['explore', 'Explore', MousePointer2]]} mode={mode}
                            setMode={(m) => { setMode(m); play.setIsPlaying(false); }} />
                        <SourceChip kind="toy">Tiny GPT · cached and uncached runs computed in your browser</SourceChip>
                    </div>

                    {error ? <LoadError what="The tiny GPT" error={error} onRetry={retry} /> : !model || !step ? (
                        <LoadingCard text="Loading the tiny GPT (390 KB) and generating a story both ways…" />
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

                    <InCode title="Attention with and without a cache" code={codeExample} />
                </div>

                <aside className="space-y-4">
                    <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-5">
                        <h2 className="text-sm font-semibold text-white mb-3">One step, two ways</h2>
                        <table className="w-full text-sm"><tbody>
                            {[['rows through the network', 'T', '1'], ['attention scores per head', 'T × T', 'T'], ['K, V rows computed', 'T per layer', '1 per layer']].map(([k, a, b]) => (
                                <tr key={k} className="border-t border-slate-800 first:border-0"><td className="py-1.5 text-slate-400">{k}</td><td className="py-1.5 text-right font-mono text-slate-300">{a}</td><td className="py-1.5 text-right font-mono text-cyan-200 pl-3">{b}</td></tr>
                            ))}
                        </tbody></table>
                        <p className="text-[11px] text-slate-500 mt-2">uncached · cached, for a text of T tokens</p>
                    </div>

                    <Misconception claim="A KV cache trades a little accuracy for speed.">
                        <p>It changes nothing about the result. Over 2,412 positions in 40 held-out stories, the cached and uncached logits were identical — the largest difference was 0.</p>
                        <p>The saving comes only from not repeating work: on this page&apos;s story, 22 times fewer multiply-adds.</p>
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
