// Classification Metrics — property suite.
// Ground truth: confusion matrices rebuilt from a 2×2 tally of (actual,
// predicted) pairs; AUC from the Mann–Whitney rank statistic; AP from
// independent per-threshold precision and recall; scikit-learn's
// confusion_matrix, roc_auc_score, average_precision_score and
// LogisticRegression on 60 sets; every number quoted in the tour recomputed;
// the threshold moves' prompts against the direction × class rule and the
// next real step; the misconception study recounted independently.
import { fileURLToPath } from 'node:url';
import { loadPage, counter, clean, balance } from './_slice.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = process.argv[2];
const m = await loadPage(root, 'app/machine-learning/classification-metrics/page.js', {
    libs: { 'lib/random.js': ['createRng', 'randomSeed'] },
    exports: ['generateSteps', 'predictFor', 'formulaFor', 'makeTest', 'fitLogistic', 'drawSet', 'sigmoid', 'confusion', 'metrics', 'rocCurve', 'trapezoid', 'prCurve',
        'thresholdMoves', 'accuracyStudy', 'T0', 'MOVES', 'N_TEST', 'N_TRAIN', 'PREVALENCE', 'RARE_N', 'RARE_PREVALENCE', 'STUDY_RUNS', 'SEP', 'DEFAULT_SEED'],
});
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);
const t = counter('classification-metrics');
const fx = (v, d = 2) => { const r = Number(v.toFixed(d)); return (Object.is(r, -0) ? 0 : r).toFixed(d).replace('-', '−'); };
const pc = (x) => `${(100 * x).toFixed(1)}%`;
const sh = (v, d = 3) => (v === null ? '—' : fx(v, d));
const has = (s, frag, label) => t.ok(s.includes(frag), () => `${label}: missing "${frag}" in: ${s}`);

/* Independent pieces. */
function tally(items, thr) {
    const M = [[0, 0], [0, 0]];                       // M[actual][predicted]
    for (const it of items) M[it.y][it.s >= thr ? 1 : 0]++;
    return { tp: M[1][1], fp: M[0][1], fn: M[1][0], tn: M[0][0] };
}
const prec = (c) => (c.tp + c.fp ? c.tp / (c.tp + c.fp) : null);
const rec = (c) => (c.tp + c.fn ? c.tp / (c.tp + c.fn) : null);
function mannWhitney(items) {
    const sorted = [...items].sort((a, b) => a.s - b.s);
    const rank = new Map();
    for (let i = 0; i < sorted.length;) {
        let j = i; while (j + 1 < sorted.length && sorted[j + 1].s === sorted[i].s) j++;
        for (let k = i; k <= j; k++) rank.set(sorted[k], (i + j) / 2 + 1);
        i = j + 1;
    }
    const P = items.filter(i => i.y).length, N = items.length - P;
    const R = items.filter(i => i.y).reduce((a, i) => a + rank.get(i), 0);
    const U = R - P * (P + 1) / 2;
    return { auc: U / (P * N), U, P, N };
}
function apIndep(items) {
    const ts = [...new Set(items.map(i => i.s))].sort((a, b) => b - a);
    let ap = 0, lastR = 0;
    for (const thr of ts) { const c = tally(items, thr); const r = rec(c); ap += (r - lastR) * prec(c); lastR = r; }
    return ap;
}
const close = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

/* 1. Counting against the independent tally, on many sets and thresholds. */
const rng = createRng(2024);
const pyJobs = [];
for (let r = 0; r < 400; r++) {
    const prevalence = [0.02, 0.05, 0.25, 0.5][r % 4], sep = [0, 0.8, 1.5, 3][(r >> 2) % 4];
    const n = r % 3 ? m.RARE_N : m.N_TEST;
    const { items, model } = m.makeTest(1000 + r, { n, prevalence, sep });
    const P = items.filter(i => i.y).length;
    t.ok(P === Math.max(1, Math.round(n * prevalence)), `set ${r}: positives`);
    for (let k = 0; k < 12; k++) {
        const thr = k === 0 ? Infinity : k === 1 ? 0 : k === 2 ? m.T0 : rng.next();
        const a = m.confusion(items, thr), b = tally(items, thr);
        t.ok(a.tp === b.tp && a.fp === b.fp && a.fn === b.fn && a.tn === b.tn, `set ${r} t=${thr}: confusion`);
        const mm = m.metrics(a);
        t.ok(close(mm.accuracy, (b.tp + b.tn) / items.length), `set ${r}: accuracy`);
        t.ok(prec(b) === null ? mm.precision === null : close(mm.precision, prec(b)), `set ${r}: precision`);
        t.ok(close(mm.recall, rec(b)), `set ${r}: recall`);
        const f1 = prec(b) === null ? null : prec(b) + rec(b) ? 2 * b.tp / (2 * b.tp + b.fp + b.fn) : 0;
        t.ok(f1 === null ? mm.f1 === null : close(mm.f1, f1), `set ${r}: F1 against 2TP / (2TP + FP + FN)`);
        t.ok(close(mm.specificity, b.tn / (b.tn + b.fp)) && close(mm.fpr, b.fp / (b.tn + b.fp)), `set ${r}: specificity and FPR`);
    }
    // ROC points are (FPR, TPR) at each distinct score, ending at (1, 1); AUC equals Mann–Whitney.
    const roc = m.rocCurve(items);
    const ts = [...new Set(items.map(i => i.s))].sort((a, b) => b - a);
    t.ok(roc.length === ts.length + 1 && roc[0].fpr === 0 && roc[0].tpr === 0, `set ${r}: ROC length`);
    ts.forEach((thr, i) => { const c = tally(items, thr); t.ok(close(roc[i + 1].tpr, rec(c)) && close(roc[i + 1].fpr, c.fp / (c.fp + c.tn)), `set ${r}: ROC point ${i}`); });
    const mw = mannWhitney(items);
    t.ok(close(m.trapezoid(roc), mw.auc, 1e-12), () => `set ${r}: AUC ${m.trapezoid(roc)} vs Mann–Whitney ${mw.auc}`);
    const pr = m.prCurve(items);
    t.ok(close(pr.ap, apIndep(items), 1e-12), `set ${r}: average precision`);
    t.ok(pr.pts.length === ts.length && close(pr.pts[pr.pts.length - 1].recall, 1), `set ${r}: PR ends at recall 1`);
    // The fit: gradient of the penalised loss is zero, and w is positive once the classes separate.
    const train = m.drawSet(createRng(7 + r), m.N_TRAIN, Math.round(m.N_TRAIN * prevalence), sep);
    const fit = m.fitLogistic(train);
    let gw = 1e-3 * fit.w, gb = 0;
    for (const p of train) { const q = m.sigmoid(fit.w * p.x + fit.b); gw += (q - p.y) * p.x; gb += q - p.y; }
    t.ok(Math.abs(gw) < 1e-8 && Math.abs(gb) < 1e-8, () => `set ${r}: Newton converged (${gw}, ${gb})`);
    if (sep >= 1.5) t.ok(model.w > 0, `set ${r}: positive slope`);
    if (r < 60) pyJobs.push({ y: items.map(i => i.y), s: items.map(i => i.s), t: m.T0, tx: train.map(p => p.x), ty: train.map(p => p.y), cm: m.confusion(items, m.T0), auc: m.trapezoid(roc), ap: pr.ap, fit });
}

/* 2. scikit-learn on 60 of the sets. */
const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dsaverse-test-')), 'cm-sets.json');
fs.writeFileSync(tmp, JSON.stringify(pyJobs.map(({ y, s, t: thr, tx, ty }) => ({ y, s, t: thr, tx, ty }))));
const sk = JSON.parse(execFileSync('python', [path.join(here, 'cm_check.py'), tmp], { encoding: 'utf8', maxBuffer: 1 << 26 }));
let maxW = 0;
pyJobs.forEach((j, i) => {
    const s = sk[i];
    t.ok(s.tp === j.cm.tp && s.fp === j.cm.fp && s.fn === j.cm.fn && s.tn === j.cm.tn, `sklearn ${i}: confusion_matrix`);
    t.ok(close(s.auc, j.auc, 1e-12), () => `sklearn ${i}: roc_auc_score ${s.auc} vs ${j.auc}`);
    t.ok(close(s.ap, j.ap, 1e-12), () => `sklearn ${i}: average_precision_score ${s.ap} vs ${j.ap}`);
    maxW = Math.max(maxW, Math.abs(s.w - j.fit.w), Math.abs(s.b - j.fit.b));
    t.ok(Math.abs(s.w - j.fit.w) < 1e-5 && Math.abs(s.b - j.fit.b) < 1e-5, () => `sklearn ${i}: LogisticRegression ${s.w},${s.b} vs ${j.fit.w},${j.fit.b}`);
});

/* 3. The tour, on many seeds. */
const prompts = [];
let tours = 0;
const kinds = {};
const seeds = [m.DEFAULT_SEED, ...Array.from({ length: 300 }, (_, i) => 31 + i * 7)];
for (const seed of seeds) {
    const steps = m.generateSteps(seed);
    tours++;
    const L = `seed ${seed}`;
    t.ok(new Set(steps.map(s => s.act)).size === 6 && steps.every((s, i) => !i || s.act >= steps[i - 1].act), `${L}: all six acts in order`);
    for (const s of steps) {
        t.ok(clean(s.explanation), () => `${L}: explanation ${s.explanation}`);
        const fm = m.formulaFor(s);
        t.ok(clean(fm) && !/null/.test(fm), () => `${L}: formula ${fm}`);
        if (s.cm) { const b = tally(s.items, s.t); t.ok(s.cm.tp === b.tp && s.cm.fp === b.fp && s.cm.fn === b.fn && s.cm.tn === b.tn, `${L}: step confusion`); }
    }
    const items = steps[0].items, n = items.length, P = items.filter(i => i.y).length, N = n - P;
    const c0 = tally(items, m.T0);
    has(steps[0].explanation, `${n} test points: ${P} actually positive`, L); has(steps[0].explanation, `${N} negative`, L);
    has(steps[1].explanation, `says yes to ${c0.tp + c0.fp} points`, L); has(steps[1].explanation, `other ${c0.fn + c0.tn}`, L);
    has(steps[2].explanation, `${c0.tp} true positives`, L); has(steps[2].explanation, `${c0.tn} true negatives`, L);
    has(steps[3].explanation, `${c0.fp} false positive`, L); has(steps[3].explanation, `${c0.fn} false negative`, L);
    has(steps[4].explanation, `(${c0.tp} + ${c0.tn}) / ${n} = ${pc((c0.tp + c0.tn) / n)}`, L);
    has(steps[5].explanation, `${c0.tp} / ${c0.tp + c0.fp} = ${sh(prec(c0))}`, L); has(steps[5].explanation, `${c0.tp} / ${P} = ${sh(rec(c0))}`, L);
    has(steps[6].explanation, `= ${sh(2 * c0.tp / (2 * c0.tp + c0.fp + c0.fn))}`, L); has(steps[6].explanation, `${c0.tn} / ${N} = ${sh(c0.tn / N)}`, L);
    has(m.formulaFor(steps[5]), String.raw`\frac{${c0.tp}}{${c0.tp + c0.fp}}`, L);

    // Act 4: independent moves, each a prompt step then a reveal step.
    const act4 = steps.filter(s => s.act === 4);
    t.ok(act4.length === 2 * m.MOVES, `${L}: ${m.MOVES} moves`);
    let lastAns = null, last2 = null;
    for (let k = 0; k < act4.length; k += 2) {
        const s = act4[k], r = act4[k + 1], i0 = steps.indexOf(s);
        t.ok(steps[i0 + 1] === r && r.t === s.next && r.next === undefined, `${L}: reveal lands on the dashed line`);
        t.ok(s.t >= 0.1 && s.t <= 0.9, `${L}: start between 0.1 and 0.9`);
        const c = tally(s.items, s.t), c2 = tally(s.items, r.t);
        t.ok(c.tp >= 1 && c.fp >= 1 && c2.tp >= 1 && c2.fp >= 1, `${L}: TP and FP at least 1 at both ends`);
        has(s.explanation, `At t = ${fx(s.t, 3)}, precision is ${sh(prec(c))} and recall ${sh(rec(c))}`, L);
        has(s.explanation, `dashed line at ${fx(s.next, 3)}`, L);
        const cross = s.items.filter(it => it.s >= Math.min(s.t, s.next) && it.s < Math.max(s.t, s.next));
        t.ok(cross.length >= 1 && cross.length <= 3 && cross.every(it => it.y === cross[0].y), `${L}: 1–3 points of one class cross`);
        t.ok(cross.map(it => it.id).sort().join() === [...s.crossing].sort().join() && [...r.crossing].sort().join() === [...s.crossing].sort().join(), `${L}: ringed points are exactly the crossing ones`);
        t.ok(Math.abs(s.next - s.t) >= 0.005, `${L}: visible move`);
        const cls = cross[0].y ? 'positive' : 'negative', raise = s.next > s.t;
        has(r.explanation, `${raise ? 'rose' : 'fell'} to ${fx(r.t, 3)}`, L);
        has(r.explanation, `${['', 'one', 'two', 'three'][cross.length]} ${cls}${cross.length === 1 ? '' : 's'} ${raise ? 'dropped out of' : 'joined'}`, L);
        has(r.explanation, `precision ${sh(prec(c))} → ${sh(prec(c2))}, recall ${sh(rec(c))} → ${sh(rec(c2))}`, L);
        t.ok(cross[0].y || rec(c) === rec(c2), `${L}: recall moves only when positives cross`);
        t.ok(m.predictFor(r, steps[i0 + 2]) === null, `${L}: no prompt on a reveal step`);
        const p = m.predictFor(s, r);
        t.ok(p !== null, `${L}: prompt on move ${k / 2}`);
        if (!p) continue;
        const rule = (raise && !cross[0].y) || (!raise && cross[0].y) ? 0 : 1;
        const before = prec(c), after = prec(c2);
        t.ok(after !== before, `${L}: precision changes strictly`);
        t.ok(p.correct === rule && p.correct === (after > before ? 0 : 1), `${L}: prompt matches the rule and the next step`);
        t.ok(new Set(p.options).size === p.options.length && clean(p.question) && clean(p.because), `${L}: prompt text`);
        has(p.because, `${sh(before)} → ${sh(after)}`, L);
        has(p.question, raise ? 'rises' : 'falls', L);
        const key = `${raise ? 'raise' : 'lower'}-${cross[0].y}`;
        kinds[key] = (kinds[key] ?? 0) + 1;
        prompts.push({ ...p, raise, pos: cross[0].y === 1, before, n: cross.length, last: lastAns, last2, recall: rec(c), t: s.t });
        last2 = lastAns; lastAns = p.correct;
    }
    // Non-walk steps never prompt.
    steps.forEach((s, i) => { if (s.act !== 4 && i < steps.length - 1) t.ok(m.predictFor(s, steps[i + 1]) === null, `${L}: no prompt outside act 4`); });

    // Act 5.
    const [r1, r2] = steps.filter(s => s.act === 5);
    const mw = mannWhitney(items);
    has(r1.explanation, `AUC = ${fx(mw.auc, 3)}`, L); has(r1.explanation, `${pc(mw.auc)} of the time — ${mw.U} of the ${P * N} pairs`, L);
    has(r2.explanation, `${pc(P / n)}`, L); has(r2.explanation, `average precision, is ${fx(apIndep(items), 3)}`, L);
    // Act 6.
    const [a, b] = steps.filter(s => s.act === 6);
    const ri = a.items, rP = ri.filter(i => i.y).length, rn = ri.length;
    t.ok(rn === m.RARE_N && rP === Math.round(m.RARE_N * m.RARE_PREVALENCE), `${L}: rare set size`);
    const none = tally(ri, Infinity), model = tally(ri, m.T0);
    t.ok(none.tp === 0 && none.fp === 0 && a.cm.tp === 0 && a.cm.fp === 0, `${L}: saying no to everyone`);
    has(a.explanation, `${rn} people, ${rP} with the condition`, L); has(a.explanation, `accuracy ${pc((rn - rP) / rn)}`, L);
    const macc = (model.tp + model.tn) / rn, nacc = (rn - rP) / rn;
    has(b.explanation, `accuracy ${pc(macc)}`, L);
    has(b.explanation, macc <= nacc ? 'no better than saying no to everyone' : `${fx(100 * (macc - nacc), 1)} points above`, L);
    has(b.explanation, `recall ${sh(rec(model))}`, L);
    has(b.explanation, `AUC is ${fx(mannWhitney(ri).auc, 3)}`, L); has(b.explanation, `Average precision is ${fx(apIndep(ri), 3)}`, L);
}

/* 4. The misconception study, recounted. */
const study = m.accuracyStudy();
let noWins = 0, acc = 0, rc = 0, auc = 0, everyNinetyFive = true;
for (let r = 1; r <= m.STUDY_RUNS; r++) {
    const { items } = m.makeTest(r * 7919, { n: m.RARE_N, prevalence: m.RARE_PREVALENCE });
    const c = tally(items, m.T0), P = items.filter(i => i.y).length;
    const a = (c.tp + c.tn) / items.length, none = (items.length - P) / items.length;
    if (pc(none) !== '95.0%') everyNinetyFive = false;
    if (none >= a) noWins++;
    acc += a; rc += rec(c); auc += mannWhitney(items).auc;
}
t.ok(everyNinetyFive, 'study: saying no scores 95.0% on every set');
t.ok(study.noWins === noWins && close(study.acc, acc / m.STUDY_RUNS, 1e-12) && close(study.recall, rc / m.STUDY_RUNS, 1e-12) && close(study.auc, auc / m.STUDY_RUNS, 1e-12), 'study recount');
// AUC does not depend on prevalence: rare and balanced sets average the same, near Φ(SEP/√2).
let aucBal = 0;
for (let r = 1; r <= m.STUDY_RUNS; r++) aucBal += mannWhitney(m.makeTest(r * 7919).items).auc;
aucBal /= m.STUDY_RUNS;
const erf = (x) => { const s = Math.sign(x); x = Math.abs(x); const tt = 1 / (1 + 0.3275911 * x); return s * (1 - (((((1.061405429 * tt - 1.453152027) * tt) + 1.421413741) * tt - 0.284496736) * tt + 0.254829592) * tt * Math.exp(-x * x)); };
const theory = 0.5 * (1 + erf(m.SEP / Math.SQRT2 / Math.SQRT2));
t.ok(Math.abs(study.auc - aucBal) < 0.02 && Math.abs(aucBal - theory) < 0.02, `AUC prevalence-free: rare ${study.auc.toFixed(3)}, balanced ${aucBal.toFixed(3)}, theory ${theory.toFixed(3)}`);

/* 5. Quiz claim: raising t never raises recall, while precision can go either way. */
let precUp = 0, precDown = 0;
for (let r = 0; r < 300; r++) {
    const { items } = m.makeTest(5000 + r, { n: 120, prevalence: 0.25, sep: 1.5 });
    const t1 = rng.next(), t2 = t1 + rng.next() * (1 - t1);
    const a = tally(items, t1), b = tally(items, t2);
    t.ok(rec(b) <= rec(a), `raising t never raises recall (${r})`);
    if (prec(a) !== null && prec(b) !== null) { if (prec(b) > prec(a)) precUp++; if (prec(b) < prec(a)) precDown++; }
}
t.ok(precUp > 0 && precDown > 0, 'precision rises and falls with a higher threshold');

/* 6. Prompt balance. */
const bal = balance(prompts, {
    'raise → rises': (p) => (p.raise ? 0 : 1),
    'positive crossed → rises': (p) => (p.pos ? 0 : 1),
    'same as last answer': (p) => p.last ?? 0,
    'opposite of last answer': (p) => (p.last === null ? 0 : 1 - p.last),
    'same as two back': (p) => p.last2 ?? 0,
    'precision below 0.6 → rises': (p) => (p.before < 0.6 ? 0 : 1),
    'recall above 0.5 → falls': (p) => (p.recall > 0.5 ? 1 : 0),
    'one point → rises': (p) => (p.n === 1 ? 0 : 1),
    'line right of 0.5 → falls': (p) => (p.t > 0.5 ? 1 : 0),
});
t.ok(bal.best <= 60, `best fixed button ${bal.best.toFixed(1)}%`);
t.done(`${bal.text}; move kinds over ${tours} tours ${JSON.stringify(kinds)}; sklearn max |Δw|,|Δb| ${maxW.toExponential(1)}; study: always-no ≥ model on ${study.noWins}/${study.runs}, model acc ${pc(study.acc)}, recall ${pc(study.recall)}, AUC ${study.auc.toFixed(3)} (balanced ${aucBal.toFixed(3)}, theory ${theory.toFixed(3)}); precision up/down on raising ${precUp}/${precDown}`);
