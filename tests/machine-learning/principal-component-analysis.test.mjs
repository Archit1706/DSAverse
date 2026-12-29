// Principal Component Analysis — property suite.
// Ground truth: covariance recomputed from the points; 2 × 2 eigenvalues
// from the closed form; Cv = λv, orthonormality, trace and the
// reconstruction Σ λ v vᵀ = C in 2D and 3D; the spread along every hunted
// direction against the sample variance of the actual shadows; the peak of
// a 0.01° sweep against λ₁ and v₁; residuals against (n − 1)λ_last; units
// and standardisation; the hunt's constraints and balance; prompts against
// the next real step; the label study recounted with an independent PCA
// and a brute-force threshold scan.
import { fileURLToPath } from 'node:url';
import { loadPage, counter, clean, balance } from './_slice.mjs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const root = process.argv[2];
const shim = path.relative(root, path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '_shims', 'tex.mjs')).split(path.sep).join('/');
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);
const m = await loadPage(root, 'app/machine-learning/principal-component-analysis/page.js', {
    libs: { 'lib/random.js': ['createRng', 'randomSeed'], 'lib/ml/pca.js': ['covariance', 'pca'], [shim]: ['texMatrix'] },
    exports: ['generateSteps', 'predictFor', 'formulaFor', 'cloud', 'cloud3', 'tourTilt', 'analyse', 'standardise', 'huntPath', 'spreadAt', 'angleOf', 'lineGap',
        'labelled', 'labelStudy', 'bestThreshold', 'N', 'N3', 'HUNT', 'GRID', 'MIN_TURN', 'SEE_RATIO', 'SEE_ANGLE', 'UNIT_SCALE', 'GAP', 'PER_CLASS', 'STUDY_RUNS'],
});
const t = counter('principal-component-analysis');
const fx = (v, d = 2) => { const r = Number(v.toFixed(d)); return (Object.is(r, -0) ? 0 : r).toFixed(d).replace('-', '−'); };
const pc = (x) => `${(100 * x).toFixed(1)}%`;
const close = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b));

// Independent pieces.
const meanOf = (X) => X[0].map((_, j) => X.reduce((s, p) => s + p[j], 0) / X.length);
const covOf = (X) => { const mu = meanOf(X), d = mu.length; return Array.from({ length: d }, (_, a) => Array.from({ length: d }, (_, b) => X.reduce((s, p) => s + (p[a] - mu[a]) * (p[b] - mu[b]), 0) / (X.length - 1))); };
const varOf = (z) => { const mu = z.reduce((s, x) => s + x, 0) / z.length; return z.reduce((s, x) => s + (x - mu) ** 2, 0) / (z.length - 1); };
const dirOf = (a) => [Math.cos(a * Math.PI / 180), Math.sin(a * Math.PI / 180)];
const eig2 = (C) => { const h = (C[0][0] + C[1][1]) / 2, r = Math.hypot((C[0][0] - C[1][1]) / 2, C[0][1]); return [h + r, h - r]; };
function checkEigen(C, A, label) {
    const d = C.length;
    A.comps.forEach((v, k) => {
        t.ok(close(Math.hypot(...v), 1, 1e-12), `${label}: v${k + 1} unit`);
        const Cv = C.map(row => row.reduce((s, x, j) => s + x * v[j], 0));
        t.ok(Cv.every((x, j) => Math.abs(x - A.lams[k] * v[j]) < 1e-9 * Math.max(1, A.lams[0])), () => `${label}: Cv${k + 1} = λv${k + 1}`);
        for (let l = k + 1; l < A.comps.length; l++) t.ok(Math.abs(A.comps[l].reduce((s, x, j) => s + x * v[j], 0)) < 1e-10, `${label}: orthogonal`);
        if (k > 0) t.ok(A.lams[k] <= A.lams[k - 1] + 1e-12, `${label}: sorted`);
    });
    t.ok(close(A.lams.reduce((s, x) => s + x, 0), C.reduce((s, r, i) => s + r[i], 0), 1e-10), `${label}: trace`);
    for (let a = 0; a < d; a++) for (let b = 0; b < d; b++) t.ok(Math.abs(A.lams.reduce((s, l, k) => s + l * A.comps[k][a] * A.comps[k][b], 0) - C[a][b]) < 1e-9 * Math.max(1, A.lams[0]), `${label}: Σλvvᵀ = C`);
}

/* 1. The engine's PCA on many clouds, 2D and 3D. */
for (let seed = 1; seed <= 120; seed++) {
    for (const stretch of [1.2, 3.11, 6]) {
        const X = m.cloud(seed, (seed * 17) % 180, stretch);
        const A = m.analyse(X);
        const C = covOf(X);
        t.ok(C.every((r, a) => r.every((x, b) => close(x, A.C[a][b], 1e-10))), 'covariance');
        const [e1, e2] = eig2(C);
        t.ok(close(A.lams[0], e1, 1e-10) && close(A.lams[1], e2, 1e-9), `seed ${seed}: closed-form eigenvalues`);
        checkEigen(C, A, `2D seed ${seed}`);
        // The spread along a direction is the variance of the shadows, and its peak is λ₁ at v₁.
        const mu = meanOf(X);
        for (const a of [0, 37, 90, 133.5]) t.ok(close(m.spreadAt(A.C, a), varOf(X.map(p => (p[0] - mu[0]) * dirOf(a)[0] + (p[1] - mu[1]) * dirOf(a)[1])), 1e-10), 'uᵀCu = variance of shadows');
        let best = -1, at = 0;
        for (let a = 0; a < 180; a += 0.01) { const v = m.spreadAt(A.C, a); if (v > best) { best = v; at = a; } }
        t.ok(close(best, A.lams[0], 1e-7) && m.lineGap(at, m.angleOf(A.comps[0])) < 0.02, () => `seed ${seed}: sweep peak (${at.toFixed(2)} vs ${m.angleOf(A.comps[0]).toFixed(2)})`);
    }
    const W = m.cloud3(seed);
    const B = m.analyse(W);
    checkEigen(covOf(W), B, `3D seed ${seed}`);
    t.ok(B.explained[2] < 0.05, () => `seed ${seed}: the 3D cloud is nearly flat (${B.explained[2]})`);
}

/* 2. Standardising removes the units. */
for (let seed = 1; seed <= 60; seed++) {
    const X = m.cloud(seed, m.tourTilt(seed));
    const Xu = X.map(p => [p[0], p[1] * m.UNIT_SCALE]);
    const S1 = m.analyse(m.standardise(X)), S2 = m.analyse(m.standardise(Xu));
    t.ok(m.lineGap(m.angleOf(S1.comps[0]), m.angleOf(S2.comps[0])) < 1e-6 && close(S1.explained[0], S2.explained[0], 1e-10), 'standardised PCA ignores units');
    t.ok([45, 135].some(a => m.lineGap(m.angleOf(S1.comps[0]), a) < 1e-6), 'standardised v₁ at 45° or 135°');
    t.ok(m.standardise(X).every(p => p.every(Number.isFinite)) && covOf(m.standardise(X)).every((r, i) => close(r[i], 1, 1e-10)), 'unit variances');
}

/* 3. The tour. */
const prompts = [];
let missingHunt = 0;
const SEEDS = 300;
for (let seed = 1; seed <= SEEDS; seed++) {
    const steps = m.generateSteps(seed);
    const V = m.cloud(seed, m.tourTilt(seed));
    const A = m.analyse(V);
    const phi = m.angleOf(A.comps[0]);
    const hunt = steps.filter(s => s.act === 2);
    if (!hunt.length) { missingHunt++; continue; }
    t.ok(hunt.length === m.HUNT + 1, `seed ${seed}: nine hunt steps`);
    // Path constraints.
    const path = hunt.map(s => s.u);
    t.ok(new Set(path).size === path.length && path.every(a => a % m.GRID === 0 && a >= 0 && a < 180), 'distinct grid angles');
    const mid = (A.lams[0] + A.lams[1]) / 2;
    const combos = {};
    for (let i = 0; i < m.HUNT; i++) {
        const a = path[i], b = path[i + 1];
        const va = varOf(V.map(p => p[0] * dirOf(a)[0] + p[1] * dirOf(a)[1])), vb = varOf(V.map(p => p[0] * dirOf(b)[0] + p[1] * dirOf(b)[1]));
        t.ok(close(hunt[i].spread, va, 1e-10), 'hunt spread is the shadows\' variance');
        t.ok(m.lineGap(a, b) >= m.MIN_TURN, 'turn');
        t.ok(Math.max(va, vb) / Math.min(va, vb) >= m.SEE_RATIO, 'visible spread change');
        t.ok(Math.abs(m.lineGap(a, phi) - m.lineGap(b, phi)) >= m.SEE_ANGLE, 'visible angle change');
        const key = (va > mid ? 'H' : 'L') + (vb > va ? 'U' : 'D');
        combos[key] = (combos[key] ?? 0) + 1;
    }
    t.ok(['LU', 'LD', 'HU', 'HD'].every(k => combos[k] === 2), () => `seed ${seed}: two of each level × answer (${JSON.stringify(combos)})`);
    steps.forEach((s, i) => {
        t.ok(clean(s.explanation) && s.explanation.length > 20, () => `seed ${seed} step ${i}: clean explanation`);
        const tex = m.formulaFor(s);
        t.ok(clean(tex) && !/(^|[^\\a-z])q?quad/.test(tex), () => `seed ${seed} step ${i}: formula (${tex.slice(0, 60)})`);
        const next = steps[i + 1];
        const p = next ? m.predictFor(s, next) : null;
        if (s.act === 2 && s.cand !== undefined) {
            t.ok(p && next.u === s.cand, 'prompt on every hunt step but the last');
            t.ok(p.correct === (next.spread > s.spread ? 0 : 1), 'prompt answer matches the next step');
            t.ok(new Set(p.options).size === 2 && [p.question, p.because].every(clean), 'prompt strings');
            // The answer must not appear in the visible text, unless it coincides with a number shown for its own sake (C's entries, earlier spreads).
            const shown = new Set([...s.tried.map(q => fx(q.v, 3)), ...[A.C[0][0], A.C[0][1], A.C[1][1]].map(x => fx(x, 3))]);
            const ans = fx(next.spread, 3);
            if (!shown.has(ans)) {
                t.ok(!s.explanation.includes(ans), 'picture text does not quote the answer');
                t.ok(!m.formulaFor(s).includes(ans.replace('−', '-')), () => `formula does not quote the answer (cand ${s.cand})`);
            }
            const tried = s.tried;
            const bestSoFar = tried.reduce((x, y) => (y.v > x.v ? y : x));
            prompts.push({ ...p, s, next, phi, mid, prev: prompts.length && prompts[prompts.length - 1].seed === seed ? prompts[prompts.length - 1] : null, seed, bestA: bestSoFar.a });
        } else t.ok(p === null, 'no prompt elsewhere');
        if (s.act === 2) {
            t.ok(s.explanation.includes(`${fx(s.spread, 3)}`), 'hunt spread quoted');
            if (i > 0 && steps[i - 1].act === 2) t.ok(s.explanation.includes(s.spread > steps[i - 1].spread ? 'more than' : 'less than'), 'more/less quoted');
        }
        if (s.eig) {
            const v1 = A.comps[0];
            const Cv = A.C.map(r => r[0] * v1[0] + r[1] * v1[1]);
            t.ok(s.explanation.includes(`(${fx(Cv[0], 3)}, ${fx(Cv[1], 3)})`) && s.explanation.includes(`${fx(A.lams[0], 3)} times`), 'Cv₁ quoted');
        }
        if (s.trace) t.ok(s.explanation.includes(`${fx(A.lams[0], 3)} + ${fx(A.lams[1], 3)} = ${fx(A.lams[0] + A.lams[1], 3)}`) && close(A.lams[0] + A.lams[1], A.C[0][0] + A.C[1][1], 1e-10), 'trace quoted');
        if (s.flatten) {
            const mu = meanOf(V), v1 = A.comps[0];
            const resid = V.reduce((acc, p) => { const d = [p[0] - mu[0], p[1] - mu[1]]; const z = d[0] * v1[0] + d[1] * v1[1]; return acc + (d[0] - z * v1[0]) ** 2 + (d[1] - z * v1[1]) ** 2; }, 0);
            t.ok(close(resid, (m.N - 1) * A.lams[1], 1e-9) && close(s.resid, resid, 1e-10), 'residual = (n − 1)λ₂');
            if (!s.strip) t.ok(s.explanation.includes(pc(A.lams[0] / A.total)), 'kept quoted');
        }
        if (s.strip) t.ok(close(varOf(s.strip), A.lams[0], 1e-10) && s.explanation.includes(`variance ${fx(A.lams[0], 3)}`), 'var(z) = λ₁');
        if (s.scene && s.proj) {
            const { W, B } = s.scene;
            const mu = meanOf(W);
            const resid = W.reduce((acc, p, n) => { const d = p.map((x, j) => x - mu[j]); const [z1, z2] = s.proj[n]; return acc + d.reduce((q, x, j) => q + (x - z1 * B.comps[0][j] - z2 * B.comps[1][j]) ** 2, 0); }, 0);
            t.ok(close(resid, (m.N3 - 1) * B.lams[2], 1e-8) && s.explanation.includes(fx((m.N3 - 1) * B.lams[2], 3)), '3D residual = (n − 1)λ₃');
            t.ok(close(varOf(s.proj.map(q => q[0])), B.lams[0], 1e-9) && close(varOf(s.proj.map(q => q[1])), B.lams[1], 1e-9), 'projected variances');
        }
        if (s.units) {
            const Vu = V.map(p => [p[0], p[1] * m.UNIT_SCALE]);
            const Cu = covOf(Vu);
            t.ok(close(Cu[1][1], 100 * A.C[1][1], 1e-10) && s.explanation.includes(fx(Cu[1][1], 2)), 'units variance');
            t.ok(m.lineGap(s.u, 90) < m.lineGap(phi, 90) + 1e-9, 'units swing v₁ towards x₂');
            t.ok(s.explanation.includes(`${Math.round(m.lineGap(s.u, 90))}° from the x₂ axis`), 'units angle quoted');
        }
        if (s.standard) t.ok(m.lineGap(s.u, s.same) < 1e-6, 'standardised answers agree');
    });
}

/* 4. Prompt balance. */
const sameDir = (a, b) => m.lineGap(a, b);
const b = balance(prompts, {
    'same answer as the previous prompt': (p) => (p.prev ? p.prev.correct : 0),
    'larger when the current spread is below the middle': (p) => (p.s.spread < p.mid ? 0 : 1),
    'larger when the dashed line is nearer horizontal': (p) => (sameDir(p.s.cand, 0) < sameDir(p.s.u, 0) ? 0 : 1),
    'larger when the dashed line is nearer vertical': (p) => (sameDir(p.s.cand, 90) < sameDir(p.s.u, 90) ? 0 : 1),
    'larger when the turn is over 45°': (p) => (sameDir(p.s.cand, p.s.u) > 45 ? 0 : 1),
    'larger when nearer the best so far (partial rule)': (p) => (sameDir(p.s.cand, p.bestA) < sameDir(p.s.u, p.bestA) ? 0 : 1),
});
console.log(b.text);
t.ok(b.best <= 55 && b.bestLabel <= 55, 'fixed-button balance');
for (const [name, rate] of b.text.split('; ').slice(1).map(x => x.split(/ (?=[\d.]+%$)/))) if (rate && !name.includes('partial rule')) t.ok(Math.abs(parseFloat(rate) - 50) <= 10, `${name} within ten points of chance (${rate})`);

/* 5. The label study, recounted. */
{
    const st = m.labelStudy();
    let pc1Better = 0, s1 = 0, s2 = 0;
    const brute = (z, y) => {
        const cuts = [-Infinity, ...[...z].sort((a, b) => a - b)];
        let best = 0;
        for (const c of cuts) { const acc = z.filter((v, i) => (v > c) === (y[i] === 1)).length / z.length; best = Math.max(best, acc, 1 - acc); }
        return best;
    };
    for (let r = 1; r <= m.STUDY_RUNS; r++) {
        const rng = createRng(r * 101);
        const { X, y } = m.labelled(r * 977 + 1, rng.next() * 180, rng.next() * 180);
        t.ok(X.length === 2 * m.PER_CLASS && y.filter(v => v === 1).length === m.PER_CLASS, 'class sizes');
        const C = covOf(X), mu = meanOf(X);
        const [l1] = eig2(C);
        // v₁ from the closed form: (c, l1 − a) normalised, or an axis when c = 0.
        let v1 = Math.abs(C[0][1]) > 1e-15 ? [C[0][1], l1 - C[0][0]] : (C[0][0] >= C[1][1] ? [1, 0] : [0, 1]);
        const n = Math.hypot(...v1); v1 = v1.map(x => x / n);
        const v2 = [-v1[1], v1[0]];
        const z1 = X.map(p => (p[0] - mu[0]) * v1[0] + (p[1] - mu[1]) * v1[1]), z2 = X.map(p => (p[0] - mu[0]) * v2[0] + (p[1] - mu[1]) * v2[1]);
        const a1 = brute(z1, y), a2 = brute(z2, y);
        t.ok(close(a1, m.bestThreshold(z1, y), 1e-12) && close(a2, m.bestThreshold(z2, y), 1e-12), 'threshold scan agrees with brute force');
        if (a1 > a2) pc1Better++;
        s1 += a1; s2 += a2;
    }
    t.ok(st.pc1Better === pc1Better && close(st.acc1, s1 / m.STUDY_RUNS, 1e-12) && close(st.acc2, s2 / m.STUDY_RUNS, 1e-12), 'label study recounted');
    console.log(`label study: PC1 better on ${pc1Better} of ${m.STUDY_RUNS}; mean threshold accuracy PC1 ${pc(s1 / m.STUDY_RUNS)}, PC2 ${pc(s2 / m.STUDY_RUNS)}`);
    // Other seeds for the class shift, so the card is not one lucky draw.
    for (const off of [5000, 9000]) {
        let w = 0;
        for (let r = 1; r <= m.STUDY_RUNS; r++) {
            const rng = createRng(off + r);
            const { X, y } = m.labelled(off * 3 + r, rng.next() * 180, rng.next() * 180);
            const A = m.analyse(X);
            if (m.bestThreshold(A.projected.map(p => p[0]), y) > m.bestThreshold(A.projected.map(p => p[1]), y)) w++;
        }
        console.log(`  other draws (${off}): PC1 better on ${w} of ${m.STUDY_RUNS}`);
        t.ok(w < m.STUDY_RUNS * 0.35, 'PC1 loses on most draws');
    }
}

console.log(`${missingHunt} of ${SEEDS} seeds had no hunt path`);
t.ok(missingHunt === 0, 'every seed finds a hunt path');
t.done(`${prompts.length} prompts`);
