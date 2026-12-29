// Normalization page suite: node normalization.test.mjs "<repo root>"
// Ground truth is independent of the page's helpers: Welford statistics in float64, lib/ml's
// float32 layerNormRows, an autograd re-derivation of the batch-norm backward pass, full
// finite-difference gradients of the deep net, PyTorch for the snippet, KaTeX for every formula.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { loadPage, counter, clean, balance } from './_slice.mjs';

const root = process.argv[2];
const REL = 'app/neural-networks/normalization/page.js';
const m = await loadPage(root, REL, {
    libs: { 'lib/random.js': ['createRng', 'randomSeed'] },
    exports: ['makeBatch', 'batchNorm', 'layerNorm', 'runningStats', 'evalNorm', 'makeDeep', 'runDeep', 'DEEP', 'DEEP_CONFIGS',
        'maxDiff', 'tourOf', 'generateSteps', 'predictFor', 'NORM_STUDY', 'DEEP_STUDY', 'B', 'D', 'MAX_B', 'EPS', 'RUN_STEPS',
        'MOMENTUM', 'MARGIN', 'BN_MIX', 'LN_MIX', 'YES_NO', 'ACTS', 'DEFAULT_SEED', 'num', 'f2', 'numD', 'sci', 'sciTex', 'tex', 'par'],
});
const lib = (f) => import(pathToFileURL(path.join(root, f)).href);
const { createRng } = await lib('lib/random.js');
const { fromRows, layerNormRows } = await lib('lib/ml/tensor.js');
const { val } = await lib('lib/ml/autograd.js');
const katex = (await import(pathToFileURL(path.join(root, 'node_modules/katex/dist/katex.mjs')).href)).default;
const src = fs.readFileSync(path.join(root, REL), 'utf8');

const t = counter('normalization');
const { B, D, MAX_B, EPS } = m;
const rel = (a, b, tol) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
const median = (a) => { const s = [...a].sort((x, y) => x - y); const h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
const two = (v) => Number(v.toPrecision(2));
const uni = (s) => Number(String(s).replace('−', '-'));

// ── independent statistics (Welford, float64) ──────────────────────────
function welford(v) {
    let mean = 0, m2 = 0;
    v.forEach((x, k) => { const d = x - mean; mean += d / (k + 1); m2 += d * (x - mean); });
    return { mean, varB: m2 / v.length, varU: m2 / (v.length - 1) };
}
const col = (rows, j) => rows.map(r => r[j]);
function bnRef(rows) {
    const st = Array.from({ length: rows[0].length }, (_, j) => welford(col(rows, j)));
    return { mu: st.map(s => s.mean), vr: st.map(s => s.varB), xhat: rows.map(r => r.map((x, j) => (x - st[j].mean) / Math.sqrt(st[j].varB + EPS))) };
}
function lnRef(rows) {
    const st = rows.map(welford);
    return { mu: st.map(s => s.mean), vr: st.map(s => s.varB), xhat: rows.map((r, i) => r.map(x => (x - st[i].mean) / Math.sqrt(st[i].varB + EPS))) };
}
const close2 = (A, Bm, tol) => A.length === Bm.length && A.every((r, i) => r.every((q, j) => Math.abs(q - Bm[i][j]) <= tol));

// ── 1. batches, batch norm, layer norm ─────────────────────────────────
for (let seed = 1; seed <= 2000; seed++) {
    const b = m.makeBatch(seed);
    t.ok(b.rows.length === MAX_B && b.rows.every(r => r.length === D) && b.spare.length === D && b.units.length === D, `batch ${seed} shape`);
    t.ok([...b.rows.flat(), ...b.spare].every(v => Number.isFinite(v) && Math.abs(v * 10 - Math.round(v * 10)) < 1e-9), `batch ${seed} one decimal`);
    t.ok(JSON.stringify(m.makeBatch(seed)) === JSON.stringify(b), `batch ${seed} deterministic`);
    for (const size of [1, 2, 3, 6, 8]) {
        const X = b.rows.slice(0, size);
        const bn = m.batchNorm(X), ln = m.layerNorm(X);
        const br = bnRef(X), lr = lnRef(X);
        t.ok(close2(bn.xhat, br.xhat, 1e-12) && bn.mu.every((v, j) => rel(v, br.mu[j], 1e-12)) && bn.vr.every((v, j) => rel(v, br.vr[j], 1e-12)), `BN vs Welford seed ${seed} size ${size}`);
        t.ok(close2(ln.xhat, lr.xhat, 1e-12) && ln.mu.every((v, i) => rel(v, lr.mu[i], 1e-12)), `LN vs Welford seed ${seed} size ${size}`);
        if (seed <= 300) {
            const f32 = layerNormRows(fromRows(X), null, null, EPS);
            t.ok(close2(ln.xhat, X.map((r, i) => r.map((q, j) => f32.data[i * D + j])), 2e-5), `LN vs lib/ml float32 seed ${seed} size ${size}`);
            // batch norm is layer norm on the transpose
            const XT = Array.from({ length: D }, (_, j) => col(X, j));
            const lt = m.layerNorm(XT).xhat;
            t.ok(bn.xhat.every((r, i) => r.every((q, j) => Math.abs(q - lt[j][i]) < 1e-12)), `BN = LN on Xᵀ seed ${seed} size ${size}`);
        }
        // γ and β apply per unit in both
        const g = [0.5, 2, -1, 3], be = [1, -2, 0.25, 0];
        const bg = m.batchNorm(X, g, be), lg = m.layerNorm(X, g, be);
        t.ok(bg.y.every((r, i) => r.every((q, j) => Math.abs(q - (g[j] * bn.xhat[i][j] + be[j])) < 1e-12)) && lg.y.every((r, i) => r.every((q, j) => Math.abs(q - (g[j] * ln.xhat[i][j] + be[j])) < 1e-12)), `γ, β seed ${seed} size ${size}`);
        if (size === 1) t.ok(bn.xhat[0].every(q => q === 0) && bg.y[0].every((q, j) => q === be[j]), `batch of 1 gives 0 and y = β, seed ${seed}`);
        if (size === 2) {
            t.ok(bn.xhat[0].every((q, j) => {
                const d = (X[0][j] - X[1][j]) / 2;
                return Math.abs(q - d / Math.sqrt(d * d + EPS)) < 1e-12 && (d === 0 ? q === 0 : Math.sign(q) === Math.sign(d) && Math.abs(q) < 1 && Math.abs(q) > 0.99);
            }), `batch of 2 is ±1 up to ε, seed ${seed}`);
        }
        if (size >= 2) {
            // columns: mean 0, variance v/(v+ε); |x̂| ≤ √(n − 1)
            for (let j = 0; j < D; j++) {
                const w = welford(col(bn.xhat, j));
                t.ok(Math.abs(w.mean) < 1e-12 && Math.abs(w.varB - br.vr[j] / (br.vr[j] + EPS)) < 1e-12, `column ${j} stats seed ${seed} size ${size}`);
            }
            t.ok(bn.xhat.flat().every(q => Math.abs(q) <= Math.sqrt(size - 1) + 1e-12), `|x̂| ≤ √(n−1) seed ${seed} size ${size}`);
        }
        // undo: γ = √(σ² + ε), β = μ
        const back = m.batchNorm(X, bn.sd, bn.mu).y;
        t.ok(close2(back, X, 1e-12), `undo seed ${seed} size ${size}`);
    }
}
t.ok((0.05 / Math.sqrt(0.0025 + EPS)).toFixed(3) === '0.998' && src.includes('a gap of 0.1 still gives 0.998') && src.includes('a gap of 0.1 gives 0.998'), 'gap 0.1 gives 0.998');

// ── 2. running statistics ──────────────────────────────────────────────
for (let seed = 1; seed <= 1000; seed++) {
    const b = m.makeBatch(seed);
    const rng = createRng(seed * 29 + 11);
    const mus = [], vus = [];
    for (let s = 0; s < m.RUN_STEPS; s++) {
        const rows = [];
        for (let r = 0; r < B; r++) { const row = []; for (const u of b.units) row.push(Math.round((u.m + u.s * rng.normal()) * 10) / 10); rows.push(row); }
        const st = Array.from({ length: D }, (_, j) => welford(col(rows, j)));
        mus.push(st.map(q => q.mean)); vus.push(st.map(q => q.varU));
    }
    // closed form of r ← 0.9 r + 0.1 x from r₀ = 0 (mean) and 1 (variance)
    const T = m.RUN_STEPS;
    const cm = Array.from({ length: D }, (_, j) => mus.reduce((a, mu, s) => a + 0.1 * 0.9 ** (T - 1 - s) * mu[j], 0));
    const cv = Array.from({ length: D }, (_, j) => 0.9 ** T + vus.reduce((a, v, s) => a + 0.1 * 0.9 ** (T - 1 - s) * v[j], 0));
    const run = m.runningStats(b);
    t.ok(run.mean.every((v, j) => rel(v, cm[j], 1e-10)) && run.var.every((v, j) => rel(v, cv[j], 1e-10)), () => `running stats seed ${seed}: ${run.mean} vs ${cm}`);
    const ev = m.evalNorm(b.rows[0], run);
    t.ok(ev.every((q, j) => Math.abs(q - (b.rows[0][j] - cm[j]) / Math.sqrt(cv[j] + EPS)) < 1e-9), `eval norm seed ${seed}`);
}
t.ok(m.MOMENTUM === 0.1 && m.RUN_STEPS === 30 && Math.round(100 * 0.9 ** 30) === 4 && src.includes('0.9³⁰ = 4%'), '0.9³⁰ = 4%');

// ── 3. the deep net: forward and backward against independent code ────
function fwd(net, bn, scale, k0 = 0, H0 = null) {
    const { n, L, batch } = m.DEEP;
    const std = scale / Math.sqrt(3 * n);
    let H = (H0 ?? net.X).map(r => [...r]);
    const spread = [];
    let minVar = Infinity;
    for (let k = k0; k < L; k++) {
        const z = H.map(h => { const o = new Array(n).fill(0); for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) o[i] += std * net.Z[k][i][j] * h[j]; return o; });
        spread.push(Math.sqrt(welford(z.flat()).varB));
        let zh = z;
        if (bn) {
            const st = Array.from({ length: n }, (_, j) => welford(col(z, j)));
            minVar = Math.min(minVar, ...st.map(q => q.varB));
            zh = z.map(r => r.map((q, j) => (q - st[j].mean) / Math.sqrt(st[j].varB + EPS)));
        }
        H = zh.map(r => r.map(q => Math.max(q, 0)));
    }
    let s = 0;
    H.forEach(h => h.forEach((q, i) => { s += net.v[i] * q / batch; }));
    return { s, spread, out: H, minVar };
}
function hiddenAt(net, bn, scale, k) {
    // H_k from an independent forward pass
    const { n, L } = m.DEEP;
    if (k === 0) return net.X;
    let H = net.X;
    for (let kk = 0; kk < k; kk++) {
        const std = scale / Math.sqrt(3 * n);
        const z = H.map(h => Array.from({ length: n }, (_, i) => net.Z[kk][i].reduce((a, w, j) => a + std * w * h[j], 0)));
        let zh = z;
        if (bn) { const st = Array.from({ length: n }, (_, j) => welford(col(z, j))); zh = z.map(r => r.map((q, j) => (q - st[j].mean) / Math.sqrt(st[j].varB + EPS))); }
        H = zh.map(r => r.map(q => Math.max(q, 0)));
    }
    return H;
}
function numGradNorm(net, bn, scale, k, h = 1e-5) {
    const Hk = hiddenAt(net, bn, scale, k);
    let ss = 0;
    for (let b = 0; b < Hk.length; b++) for (let j = 0; j < Hk[0].length; j++) {
        const P = Hk.map(r => [...r]), M = Hk.map(r => [...r]);
        P[b][j] += h; M[b][j] -= h;
        const g = (fwd(net, bn, scale, k, P).s - fwd(net, bn, scale, k, M).s) / (2 * h);
        ss += g * g;
    }
    return Math.sqrt(ss);
}
{
    const { L, batch } = m.DEEP;
    t.ok(m.DEEP.n === 16 && L === 10 && batch === 32 && src.includes('10-layer ReLU network, 16 units wide, run on a batch of 32'), 'deep net size as described');
    for (let seed = 1; seed <= 40; seed++) {
        const net = m.makeDeep(seed);
        t.ok(Math.abs(Math.hypot(...net.v) - 1) < 1e-12 && net.X.length === batch && net.Z.length === L, `deep net ${seed} shape`);
        for (const [bn, sc] of m.DEEP_CONFIGS) {
            const r = m.runDeep(net, bn, sc), f = fwd(net, bn, sc);
            t.ok(r.spread.every((v, k) => rel(v, f.spread[k], 1e-9)) && close2(r.out, f.out, 1e-9 * Math.max(1, ...f.out.flat())), `deep forward ${seed} ${bn} ×${sc}`);
            t.ok(rel(r.grad[L], 1 / Math.sqrt(batch), 1e-12), `‖∂s/∂H₁₀‖ = 1/√32, ${seed}`);
            t.ok(bn ? rel(r.minVar, f.minVar, 1e-9) : r.minVar === Infinity, `smallest unit variance ${seed} ${bn} ×${sc}`);
            t.ok(rel(r.perLayer, (r.grad[0] / r.grad[L]) ** (1 / L), 1e-12) && rel(r.spreadFactor, (r.spread[L - 1] / r.spread[0]) ** (1 / (L - 1)), 1e-12), `per-layer factors ${seed}`);
            if (seed <= 6) {
                const ks = seed === 1 ? [...Array(L).keys()] : [0];
                for (const k of ks) {
                    const ng = numGradNorm(net, bn, sc, k, 1e-5 * Math.max(1e-3, Math.min(1, Math.sqrt(welford(hiddenAt(net, bn, sc, k).flat()).varB))));
                    t.ok(rel(r.grad[k], ng, 2e-3), () => `deep backward vs finite differences net ${seed} bn=${bn} ×${sc} layer ${k}: ${r.grad[k]} vs ${ng}`);
                }
            }
        }
        // ReLU without biases is positively homogeneous: ×10 on every weight is ×10^k on z_k and ×10¹⁰ on ∂s/∂X
        const r1 = m.runDeep(net, false, 1), r10 = m.runDeep(net, false, 10);
        t.ok(r1.spread.every((v, k) => rel(r10.spread[k] / v, 10 ** (k + 1), 1e-9)) && rel(r10.grad[0] / r1.grad[0], 1e10, 1e-9), `homogeneity ${seed}`);
        // with batch norm the scale cancels in the forward pass (up to ε; section 3b removes ε)
        const n1 = m.runDeep(net, true, 1), n10 = m.runDeep(net, true, 10);
        t.ok(m.maxDiff(n10.out, n1.out) < 0.01 && n1.spread.every((v, k) => rel(n10.spread[k] / v, 10, 0.01)), `BN cancels the scale ${seed}`);
    }
}

// ── 3b. "ε's doing": the same page with ε → 10⁻¹⁴ makes ×10 and ×1 agree exactly ──
{
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nrm-eps-'));
    const pageOut = path.join(tmpRoot, REL);
    fs.mkdirSync(path.dirname(pageOut), { recursive: true });
    fs.mkdirSync(path.join(tmpRoot, 'lib'), { recursive: true });
    t.ok(src.includes('const EPS = 1e-5;'), 'EPS literal found');
    fs.writeFileSync(pageOut, src.replace('const EPS = 1e-5;', 'const EPS = 1e-14;'));
    fs.copyFileSync(path.join(root, 'lib/random.js'), path.join(tmpRoot, 'lib/random.js'));
    const z = await loadPage(tmpRoot, REL, { libs: { 'lib/random.js': ['createRng', 'randomSeed'] }, exports: ['makeDeep', 'runDeep', 'maxDiff', 'EPS'] });
    let dOut = 0, dGrad = 0;
    const gEps = [];
    for (let seed = 1; seed <= 300; seed++) {
        const net = z.makeDeep(seed);
        const a = z.runDeep(net, true, 1), b = z.runDeep(net, true, 10);
        dOut = Math.max(dOut, z.maxDiff(b.out, a.out));
        dGrad = Math.max(dGrad, Math.abs(b.grad[0] / a.grad[0] - 1));
        const a5 = m.runDeep(m.makeDeep(seed), true, 1), b5 = m.runDeep(m.makeDeep(seed), true, 10);
        gEps.push(Math.abs(b5.grad[0] / a5.grad[0] - 1));
    }
    t.ok(z.EPS === 1e-14 && dOut < 1e-8 && dGrad < 1e-6, () => `without ε: output diff ${dOut}, gradient ratio off by ${dGrad}`);
    t.ok(median(gEps) < 0.01, `with ε the ×10 / ×1 input-gradient ratio is within ${(100 * median(gEps)).toFixed(2)}% (median), ${(100 * Math.max(...gEps)).toFixed(1)}% (worst)`);
    console.log(`ε check: without ε, ×10 vs ×1 output diff ≤ ${dOut.toPrecision(2)}, gradient ratio off by ≤ ${dGrad.toPrecision(2)}; with ε the gradient ratio is off by median ${(100 * median(gEps)).toFixed(2)}%, worst ${(100 * Math.max(...gEps)).toFixed(1)}%`);
    fs.rmSync(tmpRoot, { recursive: true, force: true });
}

// ── 4. the batch-norm backward pass against autograd, on tiny nets ─────
{
    const saved = { ...m.DEEP };
    const rng = createRng(4242);
    for (let trial = 0; trial < 400; trial++) {
        const n = rng.int(2, 4), L = rng.int(1, 3), batch = rng.int(2, 5);
        Object.assign(m.DEEP, { n, L, batch });
        const X = Array.from({ length: batch }, () => Array.from({ length: n }, () => rng.normal()));
        const Z = Array.from({ length: L }, () => Array.from({ length: n }, () => Array.from({ length: n }, () => rng.normal())));
        const v0 = Array.from({ length: n }, () => rng.normal()), len = Math.hypot(...v0);
        const net = { X, Z, v: v0.map(a => a / len) };
        const bn = trial % 3 !== 0, sc = [0.5, 1, 10][trial % 3];
        const r = m.runDeep(net, bn, sc);
        // autograd
        const std = sc / Math.sqrt(3 * n);
        const HV = [X.map(row => row.map(x => val(x)))];
        for (let k = 0; k < L; k++) {
            const z = HV[k].map(h => Array.from({ length: n }, (_, i) => h.reduce((a, hj, j) => a.add(hj.mul(std * Z[k][i][j])), val(0))));
            let zh = z;
            if (bn) {
                zh = z.map(rw => rw.slice());
                for (let j = 0; j < n; j++) {
                    const mu = z.reduce((a, rw) => a.add(rw[j]), val(0)).mul(1 / batch);
                    const vr = z.reduce((a, rw) => { const d = rw[j].sub(mu); return a.add(d.mul(d)); }, val(0)).mul(1 / batch);
                    const inv = vr.add(EPS).pow(-0.5);
                    for (let b = 0; b < batch; b++) zh[b][j] = z[b][j].sub(mu).mul(inv);
                }
            }
            HV.push(zh.map(rw => rw.map(q => q.relu())));
        }
        const s = HV[L].reduce((a, h) => h.reduce((aa, q, i) => aa.add(q.mul(net.v[i] / batch)), a), val(0));
        s.backward();
        const gnorm = (Hk) => Math.sqrt(Hk.flat().reduce((a, q) => a + q.grad * q.grad, 0));
        for (let k = 0; k <= L; k++) t.ok(rel(r.grad[k], gnorm(HV[k]), 1e-9), () => `autograd trial ${trial} layer ${k}: ${r.grad[k]} vs ${gnorm(HV[k])}`);
        t.ok(r.out.every((rw, b) => rw.every((q, i) => Math.abs(q - HV[L][b][i].data) < 1e-12)), `autograd forward trial ${trial}`);
    }
    Object.assign(m.DEEP, saved);
    t.ok(m.DEEP.n === 16 && m.DEEP.L === 10 && m.DEEP.batch === 32, 'DEEP restored');
}

// ── 5. tours: every step, every prompt ─────────────────────────────────
const prompts = [];
let tours = 0, katexChecked = 0;
const TOURS = 3000;
for (let seed = 1; seed <= TOURS; seed++) {
    const steps = m.generateSteps(seed);
    const T = m.tourOf(seed);
    tours++;
    const X = m.makeBatch(seed).rows.slice(0, B);
    const br = bnRef(X), lr = lnRef(X);
    t.ok(steps.length === 17 && steps.every((s, k) => k === 0 || s.act >= steps[k - 1].act) && new Set(steps.map(s => s.act)).size === 5, `tour ${seed} shape`);
    t.ok(steps.every(s => m.ACTS.some(a => a.id === s.act && a.label === s.actName)), `tour ${seed} act names`);
    for (const s of steps) {
        t.ok(clean(s.explanation) && s.explanation.length > 40, () => `explanation seed ${seed} ${s.kind}: ${s.explanation}`);
        t.ok(clean(s.tex) && !/[−\u0000-\u0008\u000b-\u001f]/.test(s.tex) && !/- -|\+ -/.test(s.tex), () => `tex seed ${seed} ${s.kind}: ${JSON.stringify(s.tex)}`);
        t.ok(!/\d\.\d*e[-−]?\d/.test(s.tex) && !/e[−-]\d/.test(s.explanation.replace(/\bthe\b|ε/g, '')), () => `no e-notation seed ${seed} ${s.kind}`);
    }
    if (seed <= 150) {
        for (const s of steps) {
            try { katex.renderToString(s.tex, { throwOnError: true, displayMode: true }); katexChecked++; t.ok(true, ''); }
            catch (e) { t.ok(false, `KaTeX seed ${seed} ${s.kind}: ${e.message}`); }
        }
    }
    const by = Object.fromEntries(steps.map(s => [s.kind + (s.kind === 'deep' ? s.cfg : ''), s]));
    // act 1
    const ranges = Array.from({ length: D }, (_, j) => Math.max(...col(X, j)) - Math.min(...col(X, j)));
    const wide = ranges.indexOf(Math.max(...ranges)), narrow = ranges.indexOf(Math.min(...ranges));
    t.ok(by.batch.explanation.includes(`unit ${wide + 1}'s values span ${m.f2(ranges[wide])}, unit ${narrow + 1}'s only ${m.f2(ranges[narrow])}`), `act 1 ranges ${seed}`);
    const nz = by.normalize.explanation.match(/has mean (\S+) and variance 1 to within (\S+),/);
    t.ok(nz && nz[1] === '0' && uni(nz[2]) > 0 && uni(nz[2]) < 0.01, () => `normalize claim ${seed}: ${nz}`);
    t.ok(br.xhat.flat().every(q => Math.abs(q) <= Math.sqrt(5) + 1e-12) && by.normalize.explanation.includes('√5 = 2.24') && Math.sqrt(5).toFixed(2) === '2.24', `√5 bound ${seed}`);
    // the TeX arithmetic, from the numbers it shows
    {
        const f = T.bnFocus;
        const mMinus = by.normalize.tex.match(/\\frac\{(-?[\d.]+) - (-?[\d.]+)\}\{([\d.]+)\} = (-?[\d.]+)$/);
        const mm = mMinus || by.normalize.tex.match(/\\frac\{(-?[\d.]+) \+ ([\d.]+)\}\{([\d.]+)\} = (-?[\d.]+)$/);
        t.ok(!!mm, () => `normalize tex parse ${seed}: ${by.normalize.tex}`);
        if (mm) {
            const sign = mMinus ? 1 : -1;
            const [x, mu, sd, z] = [mm[1], mm[2], mm[3], mm[4]].map(Number);
            // shown values are rounded to 4 decimals: allow exactly the error that rounding μ and the spread can cause
            const slack = (5e-5 + Math.abs(z) * 5e-5) / sd + 5e-5 + 1e-9;
            t.ok(x === X[f.i][f.j] && Math.abs((x - sign * mu) / sd - z) <= slack && Math.abs(z - br.xhat[f.i][f.j]) < 5e-5, () => `normalize arithmetic ${seed}: ${by.normalize.tex}`);
        }
    }
    t.ok(by.undo.undoErr < 1e-13 && /= -?[\d.]+$/.test(by.undo.tex) && Math.abs(Number(by.undo.tex.match(/= (-?[\d.]+)$/)[1]) - X[T.bnFocus.i][T.bnFocus.j]) < 1e-9, `undo ${seed}`);
    // act 3
    {
        const f = T.lnFocus;
        const mm = by.lnNormalize.tex.match(/= (-?[\d.]+) \\qquad \\text\{\(batch norm: \} (-?[\d.]+)/);
        t.ok(mm && Math.abs(Number(mm[1]) - lr.xhat[f.i][f.j]) < 5e-5 && Math.abs(Number(mm[2]) - br.xhat[f.i][f.j]) < 5e-5, () => `lnNormalize ${seed}: ${by.lnNormalize.tex}`);
        t.ok(lr.xhat.every(r => Math.abs(welford(r).mean) < 1e-12), `rows mean 0 ${seed}`);
    }
    // act 4: batch mates
    {
        const X2 = X.map((r, i) => (i === B - 1 ? m.makeBatch(seed).spare : r));
        const b2 = bnRef(X2), l2 = m.layerNorm(X2), l1 = m.layerNorm(X);
        const lnSame = l2.xhat.slice(0, B - 1).every((r, i) => r.every((q, j) => q === l1.xhat[i][j]));
        t.ok(lnSame && by.mates.lnSame === true && by.mates.explanation.includes('examples 1 to 5 are exactly as before'), `layer norm exactly unchanged ${seed}`);
        let moved = 0;
        for (let i = 0; i < B - 1; i++) for (let j = 0; j < D; j++) if (Math.abs(b2.xhat[i][j] - br.xhat[i][j]) > 1e-12) moved++;
        t.ok(by.mates.bnMoved === moved, () => `bnMoved ${seed}: ${by.mates.bnMoved} vs ${moved}`);
        const mv = br.xhat[0].map((q, j) => Math.abs(b2.xhat[0][j] - q));
        const mj = mv.indexOf(Math.max(...mv));
        t.ok(by.mates.focus.j === mj && by.mates.explanation.includes(`Example 1 moved most in unit ${mj + 1}`), `moved most ${seed}`);
        t.ok(by.mates.explanation.includes(moved === (B - 1) * D ? `all ${moved} outputs` : `${moved} of the ${(B - 1) * D} outputs`), `moved count text ${seed}`);
    }
    {
        const two = bnRef(X.slice(0, 2));
        const sizes = two.xhat[0].filter((q, j) => X[0][j] !== X[1][j]).map(Math.abs);
        const ties = D - sizes.length;
        const want = sizes.length ? `here their sizes run from ${m.num(Math.min(...sizes))} to ${m.num(Math.max(...sizes))}` : '';
        t.ok(by.two.explanation.includes(want) && by.two.ties === ties && (ties ? by.two.explanation.includes('where the two are equal') : !by.two.explanation.includes('where the two are equal')), `batch of 2 text ${seed}`);
        t.ok(sizes.every(q => q > 0.99 && q < 1), `batch of 2 sizes ${seed}`);
        t.ok(Math.abs(Number(by.two.tex.match(/= (-?[\d.]+)$/)[1]) - two.xhat[0][T.bnFocus.j]) < 5e-5, `batch of 2 tex ${seed}`);
    }
    t.ok(T.one.xhat.flat().every(q => q === 0), `batch of 1 all zero ${seed}`);
    t.ok(by.eval.ev.every((q, j) => Math.abs(q - m.evalNorm(X[0], m.runningStats(m.makeBatch(seed)))[j]) < 1e-12), `eval ${seed}`);
    // act 5
    {
        const [R1, R10, N1, N10] = T.deep;
        t.ok(R1.spreadFactor < 1 && R1.grad[0] < R1.grad[m.DEEP.L] && R1.spread[9] < R1.spread[0], () => `"both directions vanish" ${seed}: ${R1.spreadFactor}`);
        t.ok(by.deep0.explanation.includes(`It shrinks about ×${m.numD(R1.spreadFactor, 2)} per layer`), `deep0 text ${seed}`);
        t.ok(rel(R10.spread[9] / R1.spread[9], 1e10, 1e-9), `"raised to the 10th power" ${seed}`);
        // "the spreads stay between a and b all the way down": with batch norm nothing vanishes or explodes
        t.ok(N1.spread.every(v => v > 0.2 && v < 3) && by.deep2.explanation.includes(`stay between ${m.f2(Math.min(...N1.spread))} and ${m.f2(Math.max(...N1.spread))}`), () => `BN spreads stay put ${seed}: ${N1.spread}`);
        const d10 = m.maxDiff(N10.out, N1.out);
        t.ok(by.deep3.diff10 === d10 && d10 < 0.02 && by.deep3.explanation.includes(`within ${m.sci(d10)} (ε's doing)`), `deep3 ${seed}`);
        t.ok(by.deep3.explanation.includes(`the input gradient is ${m.sci(N10.grad[0])} against ${m.sci(N1.grad[0])}`), `deep3 gradients printed ${seed}`);
    }
    // prompts
    steps.forEach((s, k) => {
        const q = m.predictFor(s, steps[k + 1]);
        if (!s.ask) { t.ok(q === null, `no prompt without ask ${seed} ${s.kind}`); return; }
        t.ok(!!q, `prompt exists ${seed} ${s.kind}`);
        if (!q) return;
        const a = s.ask, next = steps[k + 1];
        const ref = a.kind === 'bn' ? br.xhat[a.i][a.j] : lr.xhat[a.i][a.j];
        const truth = Math.abs(ref) > 1 ? 0 : 1;
        t.ok(q.correct === truth, `prompt truth ${seed} ${a.kind}`);
        t.ok(Math.abs(Math.abs(ref) - 1) >= m.MARGIN, `prompt margin ${seed}`);
        // the next step shows the answer
        const shown = a.kind === 'bn' ? next.tex.match(/= (-?[\d.]+)$/) : next.tex.match(/= (-?[\d.]+) \\qquad/);
        t.ok(shown && ((Math.abs(Number(shown[1])) > 1 ? 0 : 1) === q.correct) && next.focus.i === a.i && next.focus.j === a.j, `prompt matches next step ${seed}`);
        t.ok(q.options === m.YES_NO && new Set(q.options).size === q.options.length && clean(q.question) && clean(q.because), `prompt text ${seed}`);
        // answerable from the numbers on screen, and the because line consistent with them
        const nums = q.question.match(/x = (−?[\d.]+), .* is (−?[\d.]+) and the spread is ([\d.]+)\./);
        t.ok(!!nums, () => `question parse ${q.question}`);
        if (nums) {
            const [x, mu, sd] = nums.slice(1).map(uni);
            const onScreen = Math.abs(x - mu) > sd ? 0 : 1;
            t.ok(onScreen === q.correct, () => `answerable from shown numbers ${seed}: ${q.question}`);
            const bc = q.because.match(/= ([\d.]+), (more|less) than the spread ([\d.]+), so x̂ = (−?[\d.]+)\./);
            t.ok(bc && Math.abs(Number(bc[1]) - Math.abs(x - mu)) < 1e-9 && (bc[2] === 'more') === (Number(bc[1]) > Number(bc[3])) && Number(bc[3]) === sd, () => `because ${seed}: ${q.because}`);
        }
        const line = a.kind === 'bn' ? col(X, a.j) : X[a.i];
        const x = X[a.i][a.j];
        prompts.push({ ...q, kind: a.kind, ext: x === Math.max(...line) || x === Math.min(...line), sameBN: Math.abs(br.xhat[a.i][a.j]) > 1 ? 0 : 1, bigX: Math.abs(x) > a.sd ? 0 : 1 });
    });
}

// ── 6. prompt balance ──────────────────────────────────────────────────
const strat = {
    'always yes': () => 0,
    'extremes > 1': p => (p.ext ? 0 : 1),
    '|x| > spread (ignore mean)': p => p.bigX,
};
const repAll = balance(prompts, strat);
const repBN = balance(prompts.filter(p => p.kind === 'bn'), strat);
const repLN = balance(prompts.filter(p => p.kind === 'ln'), { ...strat, 'same as batch norm': p => p.sameBN });
for (const r of [repAll, repBN, repLN]) t.ok(Math.abs(r.best - r.chance) <= 10 && Math.abs(r.bestLabel - r.chance) <= 10, `balance ${r.text}`);
const stratRate = (L, f) => 100 * L.filter(p => f(p) === p.correct).length / L.length;
for (const [name, f] of Object.entries(strat)) t.ok(stratRate(prompts, f) <= 60 + 1e-9, `strategy ${name} ${stratRate(prompts, f).toFixed(1)}%`);
t.ok(stratRate(prompts.filter(p => p.kind === 'ln'), p => p.sameBN) <= 60, 'same-as-BN strategy');
const fracAsked = (kind) => prompts.filter(p => p.kind === kind).length / tours;
t.ok(fracAsked('bn') > 0.4 && fracAsked('ln') > 0.4, `prompts asked in most tours: bn ${(100 * fracAsked('bn')).toFixed(1)}%, ln ${(100 * fracAsked('ln')).toFixed(1)}%`);

// ── 7. the default seed ────────────────────────────────────────────────
{
    const T = m.tourOf(m.DEFAULT_SEED);
    t.ok(m.DEFAULT_SEED === 80 && T.bnAsk && T.lnAsk, 'default seed asks both prompts');
    t.ok(JSON.stringify(T.X) === JSON.stringify([[0.8, -4.6, -0.6, 0.6], [1.5, -4.3, -2.6, 0.8], [2.4, -0.3, 0.7, 1], [2, 0.7, -0.4, 0], [3.6, -2.4, -2.4, 1], [2.6, 1, -0.1, -0.7]]) && JSON.stringify(T.batch.spare) === '[1.2,-0.6,2.1,0.4]', 'default batch');
    t.ok(!T.X[0].some((v, j) => v === T.X[1][j]), 'default seed has no ties in examples 1 and 2');
}

// ── 8. the measured claims ─────────────────────────────────────────────
{
    const S = m.NORM_STUDY;
    const meds = [];
    let lnMax = 0;
    for (const b of S.sizes) {
        const d = [];
        for (let seed = 1; seed <= S.n; seed++) {
            const units = m.makeBatch(seed).units;
            const rng = createRng(seed * 53 + b);
            const rows = Array.from({ length: b }, () => units.map(u => u.m + u.s * rng.normal()));
            const a = bnRef(rows).xhat[0], la = m.layerNorm(rows).xhat[0];
            rows[b - 1] = units.map(u => u.m + u.s * rng.normal());
            const c = bnRef(rows).xhat[0], lc = m.layerNorm(rows).xhat[0];
            d.push(a.reduce((s, v, j) => s + Math.abs(c[j] - v), 0) / D);
            lnMax = Math.max(lnMax, ...la.map((v, j) => Math.abs(lc[j] - v)));
        }
        meds.push(two(median(d)));
    }
    t.ok(JSON.stringify(meds) === JSON.stringify(S.medians) && lnMax === 0, () => `NORM_STUDY ${JSON.stringify(S.medians)} vs ${JSON.stringify(meds)}, LN max ${lnMax}`);
    t.ok(meds.every((v, k) => k === 0 || v < meds[k - 1]), 'bigger batches dilute the effect');
    console.log('norm study medians:', JSON.stringify(meds), 'layer norm max change', lnMax);

    const R = { raw1: [], bn1: [], bn10: [], rawPL: [], bnPL: [], diff: 0 };
    for (let seed = 1; seed <= m.DEEP_STUDY.n; seed++) {
        const net = m.makeDeep(seed);
        const r1 = m.runDeep(net, false, 1), n1 = m.runDeep(net, true, 1), n10 = m.runDeep(net, true, 10);
        R.raw1.push(r1.grad[0]); R.bn1.push(n1.grad[0]); R.bn10.push(n10.grad[0]); R.rawPL.push(r1.perLayer); R.bnPL.push(n1.perLayer);
        R.diff = Math.max(R.diff, m.maxDiff(n10.out, n1.out));
    }
    const DS = m.DEEP_STUDY;
    t.ok(two(median(R.raw1)) === DS.raw1 && two(median(R.bn1)) === DS.bn1 && two(median(R.bn10)) === DS.bn1, () => `DEEP_STUDY gradients ${two(median(R.raw1))} ${two(median(R.bn1))} ${two(median(R.bn10))}`);
    t.ok(median(R.rawPL).toFixed(2) === DS.rawPerLayer && median(R.bnPL).toFixed(2) === DS.bnPerLayer, () => `DEEP_STUDY per layer ${median(R.rawPL).toFixed(2)} ${median(R.bnPL).toFixed(2)}`);
    t.ok(R.diff < 0.01, `BN ×10 vs ×1 output difference over 300 nets ≤ ${R.diff.toPrecision(2)}`);
    console.log('deep study:', JSON.stringify({ raw1: two(median(R.raw1)), bn1: two(median(R.bn1)), bn10: two(median(R.bn10)), rawPL: median(R.rawPL).toFixed(2), bnPL: median(R.bnPL).toFixed(2), maxDiff: R.diff.toPrecision(2) }));
    // the default net sits near the medians the text quotes
    const T = m.tourOf(m.DEFAULT_SEED);
    t.ok(Math.abs(Math.log10(T.deep[0].grad[0] / DS.raw1)) < 0.3 && Math.abs(Math.log10(T.deep[2].grad[0] / DS.bn1)) < 0.1, 'default deep net near the medians');
}

// ── 9. formatters ──────────────────────────────────────────────────────
t.ok(m.sciTex(2.7e-4) === '2.7 \\times 10^{-4}' && m.sciTex(-3.1e5) === '-3.1 \\times 10^{5}' && m.sciTex(0.434) === '0.434' && m.sciTex(0) === '0', () => `sciTex ${m.sciTex(2.7e-4)}`);
t.ok(m.sci(1.5e-5) === '1.5 × 10⁻⁵' && m.sci(0.42) === '0.42' && m.par('−1.2') === '(−1.2)' && m.par('1.2') === '1.2', 'sci and par');
t.ok(m.tex('a − −1') === 'a + 1' && m.tex('a + −1') === 'a - 1' && m.tex('−2') === '-2', 'tex tidy');
for (const line of [String.raw`\hat{x} = \frac{x - \mu}{\sqrt{\sigma^2 + \varepsilon}}`, String.raw`y = \gamma\,\hat{x} + \beta`]) {
    try { katex.renderToString(line, { throwOnError: true }); t.ok(true, ''); } catch (e) { t.ok(false, `recipe KaTeX ${e.message}`); }
}

// ── 10. quiz ───────────────────────────────────────────────────────────
{
    const quiz = src.slice(src.indexOf('const quizQuestions'), src.indexOf('const codeExample'));
    t.ok(!/\\[a-zA-Z{]/.test(quiz.replace(/\\'/g, '')) && (quiz.match(/question:/g) || []).length === 3 && new Function(quiz.replace('const quizQuestions =', 'return'))().map(q => q.options[q.correct]).join('|') === "Each unit's 32 values, one per example|So training can choose the mean and spread that suit the next layer|+1 for the larger value and −1 for the smaller, up to ε", 'quiz shape, no LaTeX');
    const opts = [...quiz.matchAll(/options: \[([\s\S]*?)\],/g)].map(mm => [...mm[1].matchAll(/'((?:[^'\\]|\\.)*)'/g)].map(x => x[1]));
    t.ok(opts.length === 3 && opts.every(o => o.length === 4 && new Set(o).size === 4), 'quiz options unique');
    t.ok(32 * 64 === 2048 && quiz.includes('All 2,048 numbers'), 'quiz arithmetic');
    t.ok(quiz.includes('+1 for the larger value and −1 for the smaller, up to ε'), 'quiz batch of 2 says up to ε');
}

// ── 11. the PyTorch snippet ────────────────────────────────────────────
{
    const code = src.match(/const codeExample = `([\s\S]*?)`;/)[1];
    const expected = code.split('\n').filter(l => /^print/.test(l)).map(l => l.split('#')[1].split('<-')[0].trim());
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nrm-code-'));
    fs.writeFileSync(path.join(tmp, 'snippet.py'), code);
    const out = execFileSync('python', ['-I', path.join(tmp, 'snippet.py')], { encoding: 'utf8' }).trim().split(/\r?\n/).map(s => s.trim());
    fs.rmSync(tmp, { recursive: true, force: true });
    t.ok(JSON.stringify(out) === JSON.stringify(expected), () => `snippet ${JSON.stringify(out)} vs ${JSON.stringify(expected)}`);
    // the snippet's batch is the page's default batch, and PyTorch agrees with the page to 4 decimals
    const T = m.tourOf(m.DEFAULT_SEED);
    const xs = code.match(/x = torch\.tensor\((\[\[[\s\S]*?\]\])\)/)[1].replace(/\s+/g, '');
    t.ok(JSON.stringify(JSON.parse(xs)) === JSON.stringify(T.X), 'snippet batch = default batch');
    t.ok(code.includes(`x2[5] = torch.tensor([${T.batch.spare.map(v => v.toFixed(1)).join(', ')}])`), 'snippet spare = default spare');
    const pt = out.map(s => JSON.parse(s));
    const r4 = (v) => Math.round(v * 1e4) / 1e4;
    const page = [T.bn.xhat[0], T.ln.xhat[0], T.bn2.xhat[0], T.ln2.xhat[0]];
    t.ok(pt.every((row, k) => row.every((v, j) => Math.abs(v - r4(page[k][j])) <= 1.01e-4)), () => `PyTorch vs page ${JSON.stringify(pt)} vs ${JSON.stringify(page.map(r => r.map(r4)))}`);
    t.ok(JSON.stringify(pt[1]) === JSON.stringify(pt[3]) && JSON.stringify(pt[0]) !== JSON.stringify(pt[2]), 'snippet: LN unchanged, BN moved');
}

// ── 12. layout, card, conventions ──────────────────────────────────────
{
    const layout = fs.readFileSync(path.join(root, 'app/neural-networks/normalization/layout.js'), 'utf8');
    t.ok(layout.includes("canonical: '/neural-networks/normalization'") && layout.includes('route="/neural-networks/normalization"'), 'layout canonical and RelatedPages');
    const index = fs.readFileSync(path.join(root, 'app/neural-networks/page.js'), 'utf8');
    const card = index.slice(index.indexOf("slug: 'normalization'"), index.indexOf("slug: 'dropout-and-weight-decay'"));
    t.ok(/available: true/.test(card) && !/\\[a-zA-Z]/.test(card), 'index card available, no LaTeX');
    t.ok(!/^export (?!default)/m.test(src) && (src.match(/^export default/gm) || []).length === 1, 'page exports only its default component');
    t.ok(!/\bsetInterval\b/.test(src) && src.includes('min="200" max="2000"') && src.includes('value={speed}'), 'controls convention');
    t.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(src), 'no emoji');
    t.ok(src.includes('accent="orange"') && src.includes('kind="live"') && src.includes('<ShapeTag'), 'accent, source chip, shape tags');
}

console.log('prompts:', repAll.text);
console.log('  batch norm:', repBN.text);
console.log('  layer norm:', repLN.text);
console.log(`tours ${tours}, KaTeX renders ${katexChecked}`);
t.done();
