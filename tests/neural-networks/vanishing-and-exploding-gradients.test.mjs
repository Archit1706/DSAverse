// Vanishing and Exploding Gradients: the activations' slopes against finite differences; every
// network's backward pass against lib/ml/autograd.js (input, hidden and weight gradients) and,
// where the gradient is big enough to measure, central differences; the ReLU scaling law (same
// masks, exactly c¹²) and dead layers against brute force; the one-unit chain against autograd;
// the bucket rule against plain thresholds; 600 tours (step layout, every quoted number with an
// independent formatter, every claim the text makes, prompts against the next real step); prompt
// balance over 3,000 tours; the 1,000-net, width and chain studies rerun with an independent
// n-unit implementation; the quiz arithmetic; the PyTorch snippet run for real.
import { loadPage, counter, clean, balance } from './_slice.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';

const root = process.argv[2];
const REL = 'app/neural-networks/vanishing-and-exploding-gradients/page.js';
const m = await loadPage(root, REL, {
    libs: { 'lib/random.js': ['createRng', 'randomSeed'] },
    exports: ['N', 'DEPTH', 'ACTIVATIONS', 'INITS', 'TOUR_CONFIGS', 'makeNet', 'norm', 'runNet', 'deadLayer', 'r2', 'makeChain',
        'EDGES', 'MARGIN', 'BUCKETS', 'bucketOf', 'nearEdge', 'numD', 'num', 'p2', 'p3', 'sub', 'sup', 'sci', 'sciTex', 'short', 'cell', 'tex',
        'ACTS', 'DEFAULT_SEED', 'CHAIN_LINKS', 'tourOf', 'generateSteps', 'predictFor', 'VEG_STUDY', 'CHAIN_STUDY'],
});
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);
const { val } = await import(pathToFileURL(path.join(root, 'lib/ml/autograd.js')).href);
const src = fs.readFileSync(path.join(root, REL), 'utf8');
const t = counter('vanishing-and-exploding-gradients');
const rel = (a, b, tol) => Math.abs(a - b) <= tol * Math.max(Math.abs(a), Math.abs(b), 1e-300);
const ACTS3 = ['sigmoid', 'tanh', 'relu'];
const INIT4 = ['default', 'xavier', 'he', 'big'];
const SUBS = '₀₁₂₃₄₅₆₇₈₉';
const subT = (k) => String(k).split('').map(c => SUBS[c]).join('');
const SUPS = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };

// ── independent formatters (built on toFixed / toExponential, not the page's helpers) ──
const fix = (v, d) => { let s = (Math.round(v * 10 ** d) / 10 ** d).toFixed(d); if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, ''); if (s === '-0') s = '0'; return s.replace('-', '−'); };
const sig = (v, d) => String(Number(v.toPrecision(d))).replace('-', '−');
function sciT(v) {
    if (v === 0) return '0';
    if (Math.abs(v) >= 0.01 && Math.abs(v) < 1000) return sig(v, 3);
    const [mm, ee] = Math.abs(v).toExponential(1).split('e');
    return `${v < 0 ? '−' : ''}${mm} × 10${String(Number(ee)).split('').map(c => SUPS[c]).join('')}`;
}
function sciTexT(v) {
    if (v === 0) return '0';
    if (Math.abs(v) >= 0.01 && Math.abs(v) < 1000) return String(Number(v.toPrecision(3)));
    const [mm, ee] = Math.abs(v).toExponential(1).split('e');
    return `${v < 0 ? '-' : ''}${mm} \\times 10^{${Number(ee)}}`;
}
const balancedBraces = (s) => { let d = 0; for (const ch of s.replace(/\\[{}]/g, '')) { if (ch === '{') d++; if (ch === '}') d--; if (d < 0) return false; } return d === 0; };
const median = (a) => { const s = [...a].sort((x, y) => x - y); const h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };

// ── independent n-unit networks: same draws as makeNet, written from the description ──
const F = { sigmoid: z => 1 / (1 + Math.exp(-z)), tanh: Math.tanh, relu: z => Math.max(0, z) };
const STD = (init, n) => ({ default: 1 / Math.sqrt(3 * n), xavier: 1 / Math.sqrt(n), he: Math.sqrt(2 / n), big: 2 * Math.sqrt(2 / n) })[init];
function drawNet(seed, n) {
    const rng = createRng(seed * 13 + 5);
    const x = []; for (let i = 0; i < n; i++) x.push(rng.normal());
    const v = []; for (let i = 0; i < n; i++) v.push(rng.normal());
    const len = Math.sqrt(v.reduce((a, b) => a + b * b, 0));
    const Z = [];
    for (let k = 0; k < 12; k++) { const M = []; for (let i = 0; i < n; i++) { const r = []; for (let j = 0; j < n; j++) r.push(rng.normal()); M.push(r); } Z.push(M); }
    return { x, v: v.map(a => a / len), Z };
}
/** Forward, then backward by explicit Jacobian-vector products, written out per layer. */
function inputGrad(net, act, init) {
    const n = net.x.length, s = STD(init, n);
    const hs = [net.x], zs = [null];
    for (let k = 0; k < 12; k++) {
        const z = new Array(n).fill(0);
        for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) z[i] += s * net.Z[k][i][j] * hs[k][j];
        zs.push(z); hs.push(z.map(F[act]));
    }
    let g = net.v.slice();
    let dead = false;
    for (let k = 12; k >= 1; k--) {
        const slope = zs[k].map((z, i) => (act === 'relu' ? (z > 0 ? 1 : 0) : act === 'tanh' ? 1 - Math.tanh(z) ** 2 : F.sigmoid(z) * (1 - F.sigmoid(z))));
        if (act === 'relu' && slope.every(q => q === 0)) dead = true;
        const u = g.map((gi, i) => gi * slope[i]);
        const next = new Array(n).fill(0);
        for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) next[j] += s * net.Z[k - 1][i][j] * u[i];
        g = next;
    }
    return { g0: Math.sqrt(g.reduce((a, b) => a + b * b, 0)), g, dead, s: net.v.reduce((a, vi, i) => a + vi * hs[12][i], 0) };
}
const forwardScore = (net, act, init) => inputGrad(net, act, init).s;

// ── 1. constants ───────────────────────────────────────────────────────
t.ok(m.N === 8 && m.DEPTH === 12, 'sizes');
t.ok(JSON.stringify(Object.keys(m.ACTIVATIONS)) === JSON.stringify(ACTS3) && JSON.stringify(Object.keys(m.INITS)) === JSON.stringify(INIT4), 'keys');
for (const k of INIT4) {
    t.ok(rel(m.INITS[k].std, STD(k, 8), 1e-15), `std ${k}`);
    t.ok(rel(m.INITS[k].std ** 2 * 8, m.INITS[k].nVar, 1e-12), `nVar = n·std² for ${k}`);
}
t.ok(m.INITS.big.std === 2 * m.INITS.he.std && m.INITS.big.std === 1 && m.INITS.he.std === 0.5, 'He 0.5, 2× He 1');
t.ok(rel(m.INITS.he.std / m.INITS.default.std, Math.sqrt(6), 1e-15) && rel((m.INITS.he.std / m.INITS.default.std) ** 12, 46656, 1e-12), 'He / default = √6, (√6)¹² = 46,656');
t.ok(JSON.stringify(m.TOUR_CONFIGS) === JSON.stringify([['sigmoid', 'default'], ['tanh', 'default'], ['tanh', 'xavier'], ['relu', 'default'], ['relu', 'he'], ['relu', 'big']]), 'tour configs');
t.ok(JSON.stringify(m.EDGES) === '[-2,-3,-4]' && m.MARGIN === 0.15 && m.BUCKETS.length === 4 && new Set(m.BUCKETS).size === 4, 'buckets');

// ── 2. slopes against finite differences ───────────────────────────────
for (const a of ACTS3) {
    const A = m.ACTIVATIONS[a];
    for (let i = 0; i <= 2400; i++) {
        const z = -12 + i * 0.01;
        if (a === 'relu' && Math.abs(z) < 1e-3) continue;
        const h = 1e-5, fd = (A.f(z + h) - A.f(z - h)) / (2 * h);
        t.ok(Math.abs(A.d(z, A.f(z)) - fd) < 1e-8, () => `${a}′(${z})`);
        t.ok(A.f(z) === F[a](z) || Math.abs(A.f(z) - F[a](z)) < 1e-15, () => `${a}(${z})`);
    }
    t.ok(a !== 'sigmoid' || Math.abs(A.d(0, A.f(0)) - 0.25) < 1e-15, 'σ′(0) = 0.25');
}
{
    let maxSig = 0;
    for (let i = 0; i <= 20000; i++) { const z = -10 + i * 0.001; maxSig = Math.max(maxSig, m.ACTIVATIONS.sigmoid.d(z, m.ACTIVATIONS.sigmoid.f(z))); }
    t.ok(maxSig <= 0.25 && maxSig > 0.2499999, `σ′ ≤ 0.25 (max ${maxSig})`);
}

// ── 3. makeNet against the independent draw ────────────────────────────
for (let seed = 1; seed <= 200; seed++) {
    const a = m.makeNet(seed), b = drawNet(seed, 8);
    t.ok(a.seed === seed && JSON.stringify(a.x) === JSON.stringify(b.x) && a.v.every((q, i) => Math.abs(q - b.v[i]) < 1e-15) && JSON.stringify(a.Z) === JSON.stringify(b.Z), `makeNet ${seed}`);
    t.ok(Math.abs(Math.hypot(...a.v) - 1) < 1e-14, `unit v ${seed}`);
}

// ── 4. runNet against autograd (and central differences where measurable) ──
function autogradNet(net, act, init) {
    const s = m.INITS[init].std;
    const xs = net.x.map((x, i) => val(x, `x${i}`));
    const Ws = net.Z.map(M => M.map(row => row.map(w => val(s * w))));
    let h = xs; const hs = [xs];
    for (let k = 0; k < 12; k++) {
        h = Ws[k].map(row => row.reduce((acc, w, j) => acc.add(w.mul(h[j])), val(0))[act]());
        hs.push(h);
    }
    const score = h.reduce((acc, hi, i) => acc.add(hi.mul(net.v[i])), val(0));
    score.backward();
    return { score: score.data, hs, Ws };
}
let autogradChecks = 0, fdChecks = 0;
for (let seed = 1; seed <= 36; seed++) {
    const net = m.makeNet(seed);
    for (const a of ACTS3) for (const i of INIT4) {
        const r = m.runNet(net, a, i);
        const g = autogradNet(net, a, i);
        t.ok(r.act === a && r.init === i && r.h.length === 13 && r.delta.length === 13 && r.z[0] === null && r.fp[0] === null && r.u[0] === null && r.wGrad[0] === null, 'shapes');
        t.ok(rel(net.v.reduce((acc, vi, j) => acc + vi * r.h[12][j], 0), g.score, 1e-12), 'score');
        for (let k = 0; k <= 12; k++) {
            for (let j = 0; j < 8; j++) {
                const ag = g.hs[k][j].grad, mine = r.delta[k][j];
                t.ok(Math.abs(ag - mine) <= 1e-9 * Math.max(Math.abs(ag), r.norms[k] * 1e-6, 1e-300), () => `δ${k}[${j}] ${a}/${i} seed ${seed}: ${mine} vs ${ag}`);
                autogradChecks++;
            }
            t.ok(rel(r.norms[k], Math.hypot(...r.delta[k]), 1e-14), 'norms');
            if (k >= 1) {
                // ∂s/∂W_k entry (i, j) = u_k[i] h_{k−1}[j]; its norm is wGrad[k]
                let sq = 0;
                for (let ii = 0; ii < 8; ii++) for (let j = 0; j < 8; j++) {
                    const ag = g.Ws[k - 1][ii][j].grad;
                    sq += ag * ag;
                    t.ok(Math.abs(ag - r.u[k][ii] * r.h[k - 1][j]) <= 1e-9 * Math.max(Math.abs(ag), r.wGrad[k] * 1e-6, 1e-300), () => `∂s/∂W${k} ${a}/${i}`);
                }
                t.ok(rel(Math.sqrt(sq), r.wGrad[k], 1e-9) || (sq === 0 && r.wGrad[k] === 0), () => `wGrad ${k} ${a}/${i}`);
                t.ok(r.u[k].every((q, ii) => q === r.delta[k][ii] * r.fp[k][ii]), 'u = f′ ⊙ δ');
            }
        }
        t.ok(rel(r.meanFp2, r.fp.slice(1).flat().reduce((acc, q) => acc + q * q, 0) / 96, 1e-12) && rel(r.expected, m.INITS[i].nVar * r.meanFp2, 1e-15), 'E[f′²] and the rule');
        t.ok(r.norms[0] === 0 ? r.average === 0 : rel(r.average ** 12, r.norms[0], 1e-9), 'average per layer');
        // the independent backward pass agrees too
        const ind = inputGrad(drawNet(seed, 8), a, i);
        t.ok(ind.g0 === 0 ? r.norms[0] === 0 : rel(ind.g0, r.norms[0], 1e-9), () => `independent ‖δ₀‖ ${a}/${i}`);
        if (r.norms[0] > 1e-3) {
            for (let j = 0; j < 8; j++) {
                const hh = 1e-6;
                const up = { ...net, x: net.x.map((x, q) => (q === j ? x + hh : x)) }, dn = { ...net, x: net.x.map((x, q) => (q === j ? x - hh : x)) };
                const fd = (forwardScore(up, a, i) - forwardScore(dn, a, i)) / (2 * hh);
                t.ok(Math.abs(fd - r.delta[0][j]) <= 1e-4 * Math.max(r.norms[0], 1), () => `fd ∂s/∂x${j} ${a}/${i} seed ${seed}: ${fd} vs ${r.delta[0][j]}`);
                fdChecks++;
            }
        }
    }
}

// ── 5. the ReLU scaling law and dead layers ────────────────────────────
let deadSeen = 0;
for (let seed = 1; seed <= 1000; seed++) {
    const net = m.makeNet(seed);
    const R = Object.fromEntries(INIT4.map(i => [i, m.runNet(net, 'relu', i)]));
    const masks = INIT4.map(i => JSON.stringify(R[i].fp));
    t.ok(new Set(masks).size === 1, `same units on at every scale ${seed}`);
    for (let k = 0; k <= 12; k++) {
        const c = m.INITS.big.std / m.INITS.he.std;   // 2
        // ‖δ_k‖ goes through 12 − k layers, so it scales by c^(12 − k)
        t.ok(R.he.norms[k] === 0 ? R.big.norms[k] === 0 : rel(R.big.norms[k] / R.he.norms[k], c ** (12 - k), 1e-9), () => `2× He / He at ${k}, seed ${seed}`);
        t.ok(R.he.norms[k] === 0 ? R.default.norms[k] === 0 : rel(R.he.norms[k] / R.default.norms[k], Math.sqrt(6) ** (12 - k), 1e-9), () => `He / default at ${k}`);
    }
    let brute = 0;
    for (let k = 12; k >= 1; k--) if (R.he.z[k].every(z => !(z > 0))) { brute = k; break; }
    t.ok(m.deadLayer(net) === brute, `deadLayer ${seed}`);
    if (brute) { deadSeen++; t.ok(INIT4.every(i => R[i].norms[0] === 0), `dead net sends back 0 at every scale ${seed}`); }
    else t.ok(INIT4.every(i => R[i].norms[0] > 0), `live net sends back > 0 ${seed}`);
}

// ── 6. the chain against autograd ──────────────────────────────────────
for (let seed = 1; seed <= 3000; seed++) {
    const C = m.makeChain(seed);
    const rng = createRng(seed * 7 + 1);
    const h0 = Math.round(rng.pick([-1, 1]) * (0.3 + 0.6 * rng.next()) * 100) / 100;
    t.ok(C.h[0] === h0 && Math.abs(h0) >= 0.3 && Math.abs(h0) <= 0.9, `h0 ${seed}`);
    const ws = [];
    for (let k = 1; k <= 12; k++) ws.push(Math.round(rng.pick([-1, 1]) * (0.5 + 1.8 * rng.next()) * 100) / 100);
    t.ok(JSON.stringify(C.w.slice(1)) === JSON.stringify(ws) && C.w[0] === null && ws.every(w => Math.abs(w) >= 0.5 && Math.abs(w) <= 2.3), `w ${seed}`);
    if (seed <= 600) {
        const hv = [val(h0)];
        for (let k = 1; k <= 12; k++) hv.push(hv[k - 1].mul(ws[k - 1]).tanh());
        hv[12].backward();
        for (let k = 0; k <= 12; k++) {
            t.ok(rel(hv[k].data, C.h[k], 1e-14), 'chain forward');
            t.ok(rel(hv[k].grad, C.delta[k], 1e-12), () => `chain ∂s/∂h${k} ${seed}`);
        }
        const prod = ws.reduce((acc, w, i) => acc * w * (1 - Math.tanh(w * hv[i].data) ** 2), 1);
        t.ok(rel(prod, C.delta[0], 1e-12), 'product of factors');
    }
    // the bucket rule against plain thresholds on the value
    const a = Math.abs(C.delta[0]);
    const want = a >= 1e-2 ? 0 : a >= 1e-3 ? 1 : a >= 1e-4 ? 2 : 3;
    const onEdge = [1e-2, 1e-3, 1e-4].some(e => a / e > 10 ** -0.15 && a / e < 10 ** 0.15);
    t.ok(m.bucketOf(C.delta[0]) === want || onEdge, () => `bucket ${seed}`);
    t.ok(m.nearEdge(C.delta[0]) === onEdge || [1e-2, 1e-3, 1e-4].some(e => Math.abs(Math.abs(Math.log10(a / e)) - 0.15) < 1e-12), () => `nearEdge ${seed}`);
}

// ── 7. formatters ──────────────────────────────────────────────────────
{
    const rng = createRng(99);
    for (let i = 0; i < 20000; i++) {
        const v = (rng.chance(0.5) ? -1 : 1) * 10 ** (-14 + 18 * rng.next());
        t.ok(m.sci(v) === sciT(v), () => `sci ${v}: ${m.sci(v)} vs ${sciT(v)}`);
        t.ok(m.sciTex(v) === sciTexT(v), () => `sciTex ${v}: ${m.sciTex(v)} vs ${sciTexT(v)}`);
        t.ok(m.num(v) === fix(v, 4) && m.numD(v, 2) === fix(v, 2), () => `num ${v}`);
        t.ok(m.p2(v) === sig(v, 2) && m.p3(v) === sig(v, 3), () => `p2/p3 ${v}`);
        t.ok(clean(m.short(v)) && clean(m.cell(v)), 'short/cell clean');
    }
    t.ok(m.sci(9.96e-5) === '1.0 × 10⁻⁴' && m.sci(2.6e-11) === '2.6 × 10⁻¹¹' && m.sci(396.2) === '396' && m.sci(1.9e8) === '1.9 × 10⁸', 'sci samples');
    t.ok(m.short(2.6e-11) === '2.6e−11' && m.short(0.5) === '0.5' && m.short(0) === '0' && m.short(1.9e8) === '1.9e8', 'short samples');
}

// ── 8. tours ───────────────────────────────────────────────────────────
const LAYOUT = [
    [1, 'chainIntro'], [1, 'chainLink'], [1, 'chainLink'], [1, 'chainLink'], [1, 'chainAll'], [1, 'chainDone'],
    [2, 'netIntro'], [2, 'layer'], [2, 'layer'], [2, 'ladder'],
    [3, 'netIntro'], [3, 'layer'], [3, 'ladder'],
    [4, 'ladder'],
    [5, 'ladder'], [5, 'compare'],
];
const prompts = [];
const claims = { reluBeatsSigmoid: 0, reluBelow: 0, reluMax: 0, xavierBeatsDefault: 0, firstSlower: 0, heAbove: 0, rerolled: 0, tours: 0 };
const ranges = { chainLow: 0, chainHigh: 0, netLow: 0, netHigh: 0 };
const SEEDS = 3000, TEXT_SEEDS = 600;
const has = (s, part) => s.includes(part);
for (let seed = 1; seed <= SEEDS; seed++) {
    const T = m.tourOf(seed);
    const steps = m.generateSteps(seed);
    const C = T.chain;
    claims.tours++;
    // the tour's net: the first seed in seed, seed + 7919, … with no dead layer
    let ns = seed; while (inputGrad(drawNet(ns, 8), 'relu', 'he').dead) ns += 7919;
    t.ok(T.net.seed === ns, `tour net ${seed}`);
    if (ns !== seed) claims.rerolled++;
    t.ok(T.ask === !m.nearEdge(C.delta[0]), 'ask flag');
    for (const [a, i] of m.TOUR_CONFIGS) t.ok(T.runs[`${a}-${i}`].norms[0] > 0, 'tour runs alive');
    const d0 = Math.abs(C.delta[0]);
    if (Math.log10(d0) < -7) ranges.chainLow++;
    if (C.delta.some(v => Math.log10(Math.abs(v)) > 1)) ranges.chainHigh++;
    for (const r of Object.values(T.runs)) { if (r.norms.some(v => Math.log10(v) < -12)) ranges.netLow++; if (r.norms.some(v => Math.log10(v) > 5)) ranges.netHigh++; }
    const SD = T.runs['sigmoid-default'], RD = T.runs['relu-default'], RH = T.runs['relu-he'], RB = T.runs['relu-big'], TX = T.runs['tanh-xavier'], TD = T.runs['tanh-default'];
    if (RD.norms[0] > SD.norms[0]) claims.reluBeatsSigmoid++;
    if (RD.norms[0] < 1e-2) claims.reluBelow++;
    claims.reluMax = Math.max(claims.reluMax, RD.norms[0]);
    if (TX.norms[0] > TD.norms[0]) claims.xavierBeatsDefault++;
    if (SD.wGrad[1] < SD.wGrad[12]) claims.firstSlower++;
    if (RH.norms[0] > RD.norms[0]) claims.heAbove++;

    t.ok(steps.length === LAYOUT.length, () => `step count ${seed}: ${steps.length}`);
    steps.forEach((s, idx) => {
        t.ok(s.act === LAYOUT[idx][0] && s.kind === LAYOUT[idx][1] && s.actName === m.ACTS[s.act - 1].label, () => `layout ${seed} ${idx}`);
        if (seed <= TEXT_SEEDS) {
            t.ok(clean(s.explanation) && s.explanation.length > 60, () => `explanation ${seed} ${idx}`);
            t.ok(typeof s.tex === 'string' && clean(s.tex) && balancedBraces(s.tex) && !s.tex.includes('−'), () => `tex ${seed} ${idx} ${s.tex}`);
            t.ok(s.ask === (s.kind === 'chainAll' && T.ask), 'ask only on chainAll');
            t.ok(s.act === 1 ? s.config === null : T.runs[s.config] !== undefined, 'config');
            t.ok(s.ghost === null || T.runs[s.ghost] !== undefined, 'ghost');
            t.ok(Number.isInteger(s.upto) && s.upto >= 0 && s.upto <= 12, 'upto');
        }
        const next = steps[idx + 1];
        const q = m.predictFor(s, next);
        if (s.kind === 'chainAll' && T.ask) {
            t.ok(q !== null, 'prompt asked');
            if (q) {
                const want = d0 >= 1e-2 ? 0 : d0 >= 1e-3 ? 1 : d0 >= 1e-4 ? 2 : 3;
                t.ok(q.correct === want, () => `prompt truth ${seed}`);
                t.ok(next.kind === 'chainDone' && next.d0 === C.delta[0] && q.correct === m.bucketOf(next.d0), 'prompt = next step');
                t.ok(q.options.length === 4 && new Set(q.options).size === 4 && clean(q.question) && clean(q.because) && has(q.because, sciT(d0)) && has(q.because, fix(next.logSum, 2)), () => `prompt text ${seed} ${q.because}`);
                prompts.push({ ...q, seed, chain: C });
            }
        } else t.ok(q === null, () => `no prompt at ${seed} ${idx} (${s.kind})`);
    });
    if (seed > TEXT_SEEDS) continue;

    // every number the text quotes, with the independent formatters
    const E = steps.map(s => s.explanation);
    t.ok(has(E[0], `h₀ = ${fix(C.h[0], 4)}`) && has(E[0], `s = h₁₂ = ${fix(C.h[12], 4)}`), () => `chainIntro ${seed}`);
    m.CHAIN_LINKS.forEach((k, j) => {
        const f = C.w[k] * (1 - C.h[k] ** 2);
        t.ok(has(E[1 + j], `${fix(C.w[k], 4)} × (1 − ${fix(C.h[k], 4)}²) = ${fix(f, 4)}.`) && has(E[1 + j], `∂s/∂h${subT(k - 1)} = ${sciT(C.delta[k - 1])}.`), () => `chainLink ${seed} ${k}: ${E[1 + j]}`);
        t.ok(has(E[1 + j], Math.abs(f) > 1 ? 'This link grows the gradient' : 'This link shrinks the gradient'), 'grows/shrinks');
        t.ok(has(steps[1 + j].tex, `= ${sciTexT(C.delta[k - 1])}`) && steps[1 + j].k === k && steps[1 + j].upto === k - 1, 'chainLink tex');
    });
    const factors = C.w.slice(1).map((w, i) => w * (1 - C.h[i + 1] ** 2));
    t.ok(has(E[4], factors.map(f => `×${sig(f, 2)}`).join(', ')), () => `chainAll list ${seed}`);
    const logSum = factors.reduce((a, f) => a + Math.log10(Math.abs(f)), 0);
    t.ok(Math.abs(steps[5].logSum - logSum) < 1e-12 && has(E[5], `add up to ${fix(logSum, 2)}, so ∂s/∂h₀ = ${sciT(C.delta[0])}.`) && has(E[5], `${factors.filter(f => Math.abs(f) < 1).length} of the 12 factors are below 1`), () => `chainDone ${seed}: ${E[5]}`);
    t.ok(has(steps[5].tex, `= ${fix(logSum, 2).replace('−', '-')}`) && has(steps[5].tex, sciTexT(C.delta[0])), 'chainDone tex');
    for (const [idx, k] of [[7, 12], [8, 11]]) {
        const fp = SD.fp[k], uN = Math.hypot(...SD.u[k]);
        t.ok(has(E[idx], `run from ${fix(Math.min(...fp), 4)} to ${fix(Math.max(...fp), 4)}`) && has(E[idx], `‖δ${subT(k - 1)}‖ = ${sciT(SD.norms[k - 1])}`) && has(E[idx], SD.norms[k - 1] > uN ? 'stretches' : 'shrinks'), () => `sigmoid layer ${seed} ${k}: ${E[idx]}`);
        t.ok(has(E[idx], `keeps ${sig(uN / SD.norms[k], 2)} of`) && has(E[idx], `by ${sig(SD.norms[k - 1] / SD.norms[k], 2)}:`), 'layer factors');
        t.ok(Math.max(...fp) <= 0.25, 'sigmoid slopes ≤ 0.25');
    }
    t.ok(has(E[9], `‖δ₀‖ = ${sciT(SD.norms[0])}`) && has(E[9], `${fix(SD.norms[0] ** (1 / 12), 4)} per layer`) && has(E[9], `${sciT(SD.wGrad[12] / SD.wGrad[1])} times further`), () => `sigmoid ladder ${seed}: ${E[9]}`);
    t.ok(has(E[10], `= ${fix(RD.expected, 4)}, where ${fix(RD.meanFp2, 4)} is the share`) && RD.fp.slice(1).flat().every(q => q === 0 || q === 1), () => `relu intro ${seed}`);
    t.ok(has(E[11], `${RD.fp[12].filter(q => q === 0).length} of the 8 units are off`) && has(E[11], `‖δ₁₁‖ = ${sciT(RD.norms[11])}`), () => `relu layer ${seed}`);
    t.ok(has(E[12], `‖δ₀‖ = ${sciT(RD.norms[0])}`) && has(E[12], `sigmoid's ${sciT(SD.norms[0])}`), () => `relu ladder ${seed}`);
    const c = m.INITS.big.std / m.INITS.default.std;
    t.ok(rel(RB.norms[0] / RD.norms[0], c ** 12, 1e-9) && rel(c, Math.sqrt(24), 1e-15), 'big / default = √24¹²');
    t.ok(has(E[13], `${fix(c, 4)}¹² = ${sciT(c ** 12)} times bigger: ‖δ₀‖ = ${sciT(RB.norms[0])}`), () => `too big ${seed}: ${E[13]}`);
    t.ok(has(E[14], `‖δ₀‖ = ${sciT(RH.norms[0])}`) && has(steps[14].tex, `${fix(RH.meanFp2, 4)} = ${fix(RH.expected, 4)}`), () => `he ${seed}`);
    t.ok(has(E[15], `‖δ₀‖ = ${sciT(TX.norms[0])} here, against ${sciT(TD.norms[0])}`), () => `compare ${seed}`);
    t.ok(steps[0].upto === 12 && steps[4].upto === 9 && steps[5].upto === 0 && steps[6].upto === 12 && steps[9].upto === 0, 'upto values');
    t.ok(steps[10].ghost === 'sigmoid-default' && steps[13].ghost === 'relu-default' && steps[14].ghost === 'relu-default', 'ghosts');
}

// ── 9. the default tour ────────────────────────────────────────────────
{
    const T = m.tourOf(m.DEFAULT_SEED);
    t.ok(m.DEFAULT_SEED === 211 && T.ask && T.net.seed === 211, 'default tour asks and keeps its own net');
    const he = T.runs['relu-he'].norms[0], sg = T.runs['sigmoid-default'].norms[0];
    t.ok(Math.abs(Math.log10(he / m.VEG_STUDY.he)) < 0.1 && Math.abs(Math.log10(sg / m.VEG_STUDY.sigmoid)) < 0.1, `default net near the medians (He ${he}, sigmoid ${sg})`);
    console.log(`default tour: chain ∂s/∂h₀ ${T.chain.delta[0].toExponential(3)} (bucket ${m.BUCKETS[m.bucketOf(T.chain.delta[0])]}), He ${he.toExponential(3)}, sigmoid ${sg.toExponential(3)}`);
}

// ── 10. the studies, rerun with the independent implementation ─────────
const study = { sigmoid: [], tanhDefault: [], tanhXavier: [], reluDefault: [], he: [], big: [], dead: 0 };
for (let seed = 1; seed <= 1000; seed++) {
    const net = drawNet(seed, 8);
    study.sigmoid.push(inputGrad(net, 'sigmoid', 'default').g0);
    study.tanhDefault.push(inputGrad(net, 'tanh', 'default').g0);
    study.tanhXavier.push(inputGrad(net, 'tanh', 'xavier').g0);
    const rd = inputGrad(net, 'relu', 'default');
    study.reluDefault.push(rd.g0);
    study.he.push(inputGrad(net, 'relu', 'he').g0);
    study.big.push(inputGrad(net, 'relu', 'big').g0);
    if (rd.dead) study.dead++;
}
const S = m.VEG_STUDY;
const two = (v) => Number(v.toPrecision(2));
const got = { sigmoid: two(median(study.sigmoid)), tanhDefault: two(median(study.tanhDefault)), tanhXavier: two(median(study.tanhXavier)), reluDefault: two(median(study.reluDefault)), he: two(median(study.he)), big: Number(median(study.big).toPrecision(3)) };
for (const k of Object.keys(got)) t.ok(S[k] === got[k], () => `VEG_STUDY.${k} ${S[k]} vs ${got[k]}`);
const heMeanSq = two(study.he.reduce((a, b) => a + b * b, 0) / 1000);
t.ok(S.n === 1000 && S.heMeanSq === heMeanSq && S.dead === study.dead && study.dead === deadSeen, () => `heMeanSq ${heMeanSq}, dead ${study.dead}/${deadSeen}`);
const widths = {};
for (const n of [16, 32, 64]) {
    const g = [];
    for (let seed = 1; seed <= 300; seed++) g.push(inputGrad(drawNet(seed, n), 'relu', 'he').g0);
    widths[n] = [two(median(g)), two(g.reduce((a, b) => a + b * b, 0) / 300)];
    t.ok(JSON.stringify(S.widths[n]) === JSON.stringify(widths[n]), () => `width ${n}: ${JSON.stringify(S.widths[n])} vs ${JSON.stringify(widths[n])}`);
}
t.ok(widths[16][0] < widths[32][0] && widths[32][0] < widths[64][0] && S.he < widths[16][0], 'the median rises with width');
{
    const d = [];
    for (let seed = 1; seed <= 1000; seed++) d.push(Math.abs(m.makeChain(seed).delta[0]));
    const cs = { n: 1000, median: two(median(d)), grew: d.filter(v => v > 1).length };
    t.ok(JSON.stringify(m.CHAIN_STUDY) === JSON.stringify(cs), () => `CHAIN_STUDY ${JSON.stringify(m.CHAIN_STUDY)} vs ${JSON.stringify(cs)}`);
    console.log('chain study:', JSON.stringify(cs), 'quartiles', [0.25, 0.5, 0.75].map(q => Math.log10([...d].sort((a, b) => a - b)[Math.floor(q * 1000)]).toFixed(2)).join(' '));
}
// the card's claims
t.ok(src.includes('exactly 6⁶ = 46,656 times larger') && study.he.every((v, i) => (v === 0 ? study.reluDefault[i] === 0 : rel(v / study.reluDefault[i], 46656, 1e-9))), 'He / default = 46,656 on every net');
t.ok(study.big.every((v, i) => (v === 0 ? study.he[i] === 0 : rel(v / study.he[i], 4096, 1e-9))), '2× He / He = 4,096 on every net');

// ── 11. quiz ───────────────────────────────────────────────────────────
{
    const quiz = src.slice(src.indexOf('const quizQuestions'), src.indexOf('const codeExample'));
    t.ok(!/\\[a-zA-Z{]/.test(quiz.replace(/\\'/g, '')) && (quiz.match(/question:/g) || []).length === 3 && new Function(quiz.replace('const quizQuestions =', 'return'))().map(q => q.options[q.correct]).join('|') === "About 0.0002, since 0.5¹² = 1/4096|σ′(z) is at most 0.25, so every layer shrinks the gradient|It is multiplied by exactly 2¹² = 4,096", 'quiz shape, no LaTeX');
    t.ok(Math.abs(0.5 ** 12 - 0.00024) < 5e-6 && 2 ** 12 === 4096 && quiz.includes('2¹² = 4,096') && quiz.includes('0.5¹² = 1/4096 ≈ 0.00024'), 'quiz arithmetic');
    t.ok(fix(Math.log10(0.5) * 12, 1) === '−3.6' && quiz.includes('for −3.6 in total') && (0.25 ** 12).toPrecision(1) === '6e-8' && quiz.includes('0.25¹² ≈ 6 × 10⁻⁸'), 'quiz logs');
    const all = [...src.matchAll(/'([^'\\]*(?:\\.[^'\\]*)*)'/g)].length;
    t.ok(all > 0, 'source parsed');
}

// ── 12. the PyTorch snippet ────────────────────────────────────────────
{
    const code = src.match(/const codeExample = `([\s\S]*?)`;/)[1];
    const expected = code.split('\n').filter(l => /^print/.test(l)).map(l => l.split('#')[1].split('->')[0].trim());
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'veg-code-'));
    fs.writeFileSync(path.join(tmp, 'snippet.py'), code);
    const out = execFileSync('python', ['-I', path.join(tmp, 'snippet.py')], { encoding: 'utf8' }).trim().split(/\r?\n/).map(s => s.trim());
    fs.rmSync(tmp, { recursive: true, force: true });
    t.ok(JSON.stringify(out) === JSON.stringify(expected), () => `snippet ${JSON.stringify(out)} vs ${JSON.stringify(expected)}`);
    // PyTorch's own init and ours tell the same story: within a factor of 2 of the page's medians
    const pt = out.map(Number);
    t.ok(Math.abs(Math.log10(pt[0] / S.sigmoid)) < 0.3 && Math.abs(Math.log10(pt[1] / S.reluDefault)) < 0.3 && Math.abs(Math.log10(pt[2] / S.he)) < 0.3, () => `snippet vs page medians ${pt}`);
}

// ── 13. the index card and layout ──────────────────────────────────────
{
    const layout = fs.readFileSync(path.join(root, 'app/neural-networks/vanishing-and-exploding-gradients/layout.js'), 'utf8');
    t.ok(layout.includes("canonical: '/neural-networks/vanishing-and-exploding-gradients'") && layout.includes('route="/neural-networks/vanishing-and-exploding-gradients"'), 'layout canonical and RelatedPages');
    t.ok(!/^export (?!default)/m.test(src) && (src.match(/^export default/gm) || []).length === 1, 'page exports only its default component');
    t.ok(!/\bsetInterval\b/.test(src) && src.includes('min="200" max="2000"') && src.includes('value={speed}'), 'controls convention');
    t.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(src), 'no emoji');
    // the Lab's 2× He message prints the exact ratio (section 5 shows it is 2¹² on every net)
    t.ok(src.includes("is exactly ${Math.round(run.norms[0] / he.norms[0]).toLocaleString('en-US')} = 2¹² times") && (4096).toLocaleString('en-US') === '4,096', 'Lab ratio printed exactly');
}

// ── report ─────────────────────────────────────────────────────────────
const cue = (name, f) => {
    // the best mapping of one cue's quartiles to buckets, chosen with hindsight on these prompts
    const vals = prompts.map(f).sort((a, b) => a - b);
    const qs = [0.25, 0.5, 0.75].map(q => vals[Math.floor(q * vals.length)]);
    const quart = (v) => qs.filter(x => v > x).length;
    const pick = (dir) => (p) => (dir ? 3 - quart(f(p)) : quart(f(p)));
    const a = prompts.filter(p => pick(0)(p) === p.correct).length, b = prompts.filter(p => pick(1)(p) === p.correct).length;
    return `${name} ${(100 * Math.max(a, b) / prompts.length).toFixed(1)}%`;
};
const rep = balance(prompts);
t.ok(Math.abs(rep.best - rep.chance) <= 10 && Math.abs(rep.bestLabel - rep.chance) <= 10, `balance ${rep.text}`);
const fac = (p) => p.chain.factor.slice(1);
const single = [
    cue('|h₀|', p => Math.abs(p.chain.h[0])),
    cue('smallest factor', p => Math.min(...fac(p).map(Math.abs))),
    cue('largest factor', p => Math.max(...fac(p).map(Math.abs))),
    cue('mean |w|', p => p.chain.w.slice(1).reduce((a, w) => a + Math.abs(w), 0)),
    cue('saturated units (|h| > 0.9)', p => p.chain.h.slice(1).filter(h => Math.abs(h) > 0.9).length + 1e-6 * Math.abs(p.chain.h[0])),
];
const estimate = [
    cue('factors below 0.5 (an estimate)', p => fac(p).filter(f => Math.abs(f) < 0.5).length + 1e-6 * Math.random()),
    cue('factors below 1 (an estimate)', p => fac(p).filter(f => Math.abs(f) < 1).length + 1e-6 * Math.random()),
];
console.log('prompts:', rep.text);
console.log('single cues (hindsight quartiles):', single.join(', '));
console.log('estimation heuristics:', estimate.join(', '));
console.log('asked in', `${prompts.length}/${SEEDS} tours; bucket counts`, JSON.stringify([0, 1, 2, 3].map(b => prompts.filter(p => p.correct === b).length)));
console.log('claims over', SEEDS, 'tours:', JSON.stringify({ ...claims, reluMax: claims.reluMax.toExponential(2) }));
console.log('off-scale bars:', JSON.stringify(ranges));
console.log(`checks: ${autogradChecks} autograd entries, ${fdChecks} finite differences`);
console.log('study:', JSON.stringify({ ...got, heMeanSq, dead: study.dead, widths }));
t.done();
