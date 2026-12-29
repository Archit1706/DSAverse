// PCA checked against identities that do not use the library's own eigen-solver:
// naive covariance, S = Σ λ v vᵀ (reconstruction), orthonormality, Sv = λv,
// trace and Frobenius identities, closed-form 2×2 eigenvalues, an independent
// power iteration for the top component, and projected variances.
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const root = process.argv[2];
const { pca, covariance, eigSym, powerIteration } = await import(pathToFileURL(path.join(root, 'lib/ml/pca.js')));
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')));

let checks = 0, fails = 0;
const ok = (c, msg) => { checks++; if (!c) { fails++; if (fails < 15) console.log('FAIL', msg); } };
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);

function naiveCov(rows) {
  const n = rows.length, d = rows[0].length;
  const m = Array.from({ length: d }, (_, j) => rows.reduce((s, r) => s + r[j], 0) / n);
  return Array.from({ length: d }, (_, a) => Array.from({ length: d }, (_, b) => rows.reduce((s, r) => s + (r[a] - m[a]) * (r[b] - m[b]), 0) / (n - 1)));
}
function testPower(S, iters = 20000) {
  let v = S.map((_, i) => 1 / (i + 1.3));
  for (let t = 0; t < iters; t++) { const w = S.map(r => dot(r, v)); const n = Math.hypot(...w) || 1; v = w.map(x => x / n); }
  return { l: dot(S.map(r => dot(r, v)), v), v };
}

let gapSkips = 0;
for (let trial = 0; trial < 500; trial++) {
  const rng = createRng(1000 + trial);
  const d = 2 + rng.int(0, 6), n = 3 + rng.int(0, 60);
  const Mx = Array.from({ length: d }, () => Array.from({ length: d }, () => rng.normal() * (1 + rng.int(0, 3))));
  // sometimes force near-equal variances or a flat direction
  if (trial % 7 === 0) for (let a = 0; a < d; a++) for (let b = 0; b < d; b++) Mx[a][b] = a === b ? 2 + 1e-4 * a : 0;
  if (trial % 11 === 0) for (let b = 0; b < d; b++) Mx[d - 1][b] = 0;
  const rows = Array.from({ length: n }, () => { const z = Array.from({ length: d }, () => rng.normal()); return Mx.map(r => dot(r, z) + 3); });
  const res = pca(rows, d);
  const S = naiveCov(rows);
  const C = covariance(rows).C;
  const sc = Math.max(1, ...S.map((r, i) => Math.abs(r[i])));
  for (let a = 0; a < d; a++) for (let b = 0; b < d; b++) ok(Math.abs(S[a][b] - C[a][b]) < 1e-9 * sc, 'cov');

  // reconstruction S = Σ λ v vᵀ  (with raw eigenvalues — variances clamp tiny negatives to 0)
  const raw = eigSym(S);
  for (let a = 0; a < d; a++) for (let b = 0; b < d; b++) {
    const r = raw.reduce((s, p) => s + p.value * p.vector[a] * p.vector[b], 0);
    ok(Math.abs(r - S[a][b]) < 1e-9 * sc, `recon ${trial}`);
  }
  ok(Math.abs(res.variances.reduce((a, b) => a + b, 0) - S.reduce((s, r, i) => s + r[i], 0)) < 1e-8 * sc, `trace ${trial}`);
  const frob = S.reduce((s, r) => s + r.reduce((t, x) => t + x * x, 0), 0);
  ok(Math.abs(raw.reduce((s, p) => s + p.value ** 2, 0) - frob) < 1e-8 * sc * sc, `frobenius ${trial}`);

  for (let i = 0; i < d; i++) {
    const v = res.components[i];
    ok(Math.abs(Math.hypot(...v) - 1) < 1e-10, 'unit');
    for (let j = 0; j < i; j++) ok(Math.abs(dot(v, res.components[j])) < 1e-10, `orth ${trial} ${i} ${j}`);
    const Sv = S.map(r => dot(r, v));
    ok(Math.hypot(...Sv.map((x, t) => x - res.variances[i] * v[t])) < 1e-8 * sc, `Sv=lv ${trial} ${i}`);
    if (i > 0) ok(res.variances[i] <= res.variances[i - 1] + 1e-12 * sc, 'descending');
    ok(res.variances[i] >= 0, 'nonneg');
  }
  if (d === 2) {
    const [[a, b], [, c]] = S;
    const m = (a + c) / 2, r = Math.sqrt(((a - c) / 2) ** 2 + b * b);
    ok(Math.abs(res.variances[0] - (m + r)) < 1e-9 * sc && Math.abs(res.variances[1] - Math.max(0, m - r)) < 1e-9 * sc, `2x2 closed form ${trial}`);
  }
  // independent power iteration for the top component, where the gap is clear
  const gap = res.variances.length > 1 ? (res.variances[0] - res.variances[1]) / sc : 1;
  if (gap > 0.05) {
    const p = testPower(S);
    ok(Math.abs(p.l - res.variances[0]) < 1e-7 * sc, `power value ${trial}`);
    ok(Math.abs(Math.abs(dot(p.v, res.components[0])) - 1) < 1e-7, `power vector ${trial}`);
  } else gapSkips++;

  ok(Math.abs(res.explained.reduce((a, b) => a + b, 0) - 1) < 1e-9 || res.total === 0, `explained ${trial}`);
  for (let i = 0; i < Math.min(3, d); i++) {
    const col = res.projected.map(p => p[i]);
    const mean = col.reduce((a, b) => a + b, 0) / n;
    ok(Math.abs(mean) < 1e-9 * (1 + sc), 'projected mean 0');
    const varc = col.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1);
    ok(Math.abs(varc - res.variances[i]) < 1e-8 * sc, `projected variance ${trial} ${i}`);
    for (let j = 0; j < i; j++) {
      const colj = res.projected.map(p => p[j]);
      ok(Math.abs(col.reduce((s, x, t) => s + x * colj[t], 0) / (n - 1)) < 1e-8 * sc, `uncorrelated ${trial}`);
    }
  }
  for (const v of res.components) { let b = 0; v.forEach((x, j) => { if (Math.abs(x) > Math.abs(v[b])) b = j; }); ok(v[b] > 0, 'sign'); }
  ok(JSON.stringify(pca(rows, d).components) === JSON.stringify(res.components), 'deterministic');
  // k < d gives the leading prefix
  const two = pca(rows, 2);
  ok(two.components.length === 2 && JSON.stringify(two.components) === JSON.stringify(res.components.slice(0, 2)), 'prefix');
}
// powerIteration trail converges to the top component on a clear-gap matrix
const S = [[4, 1], [1, 2]];
const trail = powerIteration(S, { iters: 40 });
const top = pca([[0, 0]], 1); // trivial call still works
ok(top.variances[0] === 0, 'single row');
const last = trail[trail.length - 1];
const lam = 3 + Math.sqrt(2);
ok(Math.abs(last.value - lam) < 1e-9, `power trail value ${last.value}`);
console.log(`pca: ${checks} checks, ${fails} failures; ${gapSkips} power-iteration cross-checks skipped (eigengap < 5%)`);
process.exit(fails ? 1 : 0);
