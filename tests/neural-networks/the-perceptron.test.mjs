// The Perceptron — property suite.
// Ground truth: an independent perceptron written here, scikit-learn's
// hard-margin SVM for the widest-margin line, a grid count for the shaded
// half-plane, the margin study replayed from scratch, and the NumPy snippet
// run for real. Every number quoted in the step text is recomputed.
import { loadPage, counter, clean, balance } from './_slice.mjs';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const root = process.argv[2];
const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);
const m = await loadPage(root, 'app/neural-networks/the-perceptron/page.js', {
    libs: { 'lib/random.js': ['createRng', 'randomSeed'], 'lib/ml/useTrainer.js': ['useTrainer'] },
    exports: ['separable', 'overlapping', 'trainLog', 'maxMargin', 'marginOf', 'marginStudy', 'boundarySegment', 'tourData', 'pickAsks',
        'generateSteps', 'predictFor', 'formulaFor', 'labPoints', 'labStart', 'labVisit', 'yesRegion', 'zOf', 'out',
        'N_TOUR', 'ETA', 'GAP', 'MAX_EPOCHS', 'DEFAULT_SEED', 'STUDY_RUNS', 'RANGE', 'XOR_PTS', 'ACTS', 'LAB_N'],
});
const src = fs.readFileSync(path.join(root, 'app/neural-networks/the-perceptron/page.js'), 'utf8');
const layoutSrc = fs.readFileSync(path.join(root, 'app/neural-networks/the-perceptron/layout.js'), 'utf8');
const t = counter('the-perceptron');
const num = (s) => Number(s.replace('−', '-'));
const f2 = (v, d = 2) => { const r = Number(v.toFixed(d)); return (Object.is(r, -0) ? 0 : r).toFixed(d).replace('-', '−'); };
const fz = (z) => { const s = f2(z, 3); return s.endsWith('0') ? s.slice(0, -1) : s; };
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;
const colour = (y) => (y ? 'orange' : 'blue');

// ── independent perceptron ─────────────────────────────
// Float z with ties snapped (|z| < 1e-9 → 0), as any careful implementation must;
// exactPerceptron below checks the same decisions in integer arithmetic.
const snap = (z) => (Math.abs(z) < 1e-9 ? 0 : z);
function perceptron(pts, w0, b0, eta, maxEpochs, useBias = true) {
    let w1 = w0[0], w2 = w0[1], b = b0;
    const epochs = [];
    for (let e = 0; e < maxEpochs; e++) {
        const visits = [];
        let mistakes = 0;
        for (let k = 0; k < pts.length; k++) {
            const [a, c] = pts[k].x;
            const z = snap(w1 * a + w2 * c + b);
            const yhat = z >= 0 ? 1 : 0;
            const before = [w1, w2, b];
            if (yhat !== pts[k].y) {
                const d = eta * (pts[k].y - yhat);
                w1 += d * a; w2 += d * c; if (useBias) b += d;
                mistakes++;
            }
            visits.push({ k, z, yhat, before, after: [w1, w2, b], updated: yhat !== pts[k].y });
        }
        epochs.push({ mistakes, visits, end: [w1, w2, b] });
        if (!mistakes) break;
    }
    return { epochs, converged: epochs[epochs.length - 1].mistakes === 0, end: [w1, w2, b] };
}
/* Exact integer perceptron for one-decimal points, one-decimal w0 and η ∈ {0.5, 1}:
   W = 20w, B = 20b and X = 10x are integers, and 200z = W·X + 10B. */
function exactPerceptron(pts, w0, eta, maxEpochs) {
    const X = pts.map(p => [Math.round(p.x[0] * 10), Math.round(p.x[1] * 10)]);
    let W = [Math.round(w0[0] * 20), Math.round(w0[1] * 20)], B = 0;
    const step = eta === 0.5 ? 1 : 2;
    const decisions = [];
    for (let e = 0; e < maxEpochs; e++) {
        let mistakes = 0;
        pts.forEach((p, k) => {
            const z200 = W[0] * X[k][0] + W[1] * X[k][1] + 10 * B;
            const yhat = z200 >= 0 ? 1 : 0;
            decisions.push(yhat);
            if (yhat !== p.y) {
                const s = (p.y - yhat) * step;
                W = [W[0] + s * X[k][0], W[1] + s * X[k][1]];
                B += s * 10;
                mistakes++;
            }
        });
        if (!mistakes) break;
    }
    return { decisions, end: [W[0] / 20, W[1] / 20, B / 20] };
}
const wrongCount = (pts, w, b) => pts.filter(p => (snap(w[0] * p.x[0] + w[1] * p.x[1] + b) >= 0 ? 1 : 0) !== p.y).length;
const oneDecimal = (v) => near(v * 10, Math.round(v * 10), 1e-9);

// ── 1. data ─────────────────────────────────────────────
const rng = createRng(4242);
const SEEDS = [...new Set([m.DEFAULT_SEED, ...Array.from({ length: 30 }, (_, i) => i + 1), ...Array.from({ length: 170 }, () => rng.int(1, 2 ** 31 - 1))])];
for (const seed of SEEDS.slice(0, 80)) {
    for (const [n, gap] of [[m.N_TOUR, m.GAP], [20, 0.08], [30, m.GAP]]) {
        const { pts, u, c } = m.separable(seed, n, gap);
        t.ok(pts.length === n, `separable ${seed}: size`);
        t.ok(near(Math.hypot(...u), 1, 1e-12), 'separable: unit normal');
        const keys = new Set(pts.map(p => p.x.join(',')));
        t.ok(keys.size === n, `separable ${seed}: distinct points`);
        for (const p of pts) {
            const d = u[0] * p.x[0] + u[1] * p.x[1] - c;
            t.ok(oneDecimal(p.x[0]) && oneDecimal(p.x[1]) && Math.abs(p.x[0]) <= 1 && Math.abs(p.x[1]) <= 1, 'separable: one decimal, in [−1, 1]');
            t.ok(Math.abs(d) >= gap && p.y === (d > 0 ? 1 : 0), `separable ${seed}: label and gap`);
        }
    }
}

// ── 2. trainLog against the independent perceptron ─────
for (const seed of SEEDS) {
    const { pts } = m.separable(seed, 15, 0.05);
    const r2 = createRng(seed + 5);
    const w0 = [Math.round(r2.normal(0, 0.7) * 10) / 10, Math.round(r2.normal(0, 0.7) * 10) / 10];
    for (const [eta, useBias] of [[0.5, true], [1, true], [0.1, true], [0.5, false]]) {
        const a = m.trainLog(pts, w0, 0, eta, 300, useBias), b = perceptron(pts, w0, 0, eta, 300, useBias);
        t.ok(a.epochs.length === b.epochs.length && a.converged === b.converged, `trainLog ${seed}: epochs ${a.epochs.length} vs ${b.epochs.length}`);
        a.epochs.forEach((ep, e) => {
            const be = b.epochs[e];
            t.ok(ep.mistakes === be.mistakes, 'trainLog: mistakes per epoch');
            ep.visits.forEach((v, k) => {
                const bv = be.visits[k];
                t.ok(v.k === k && near(v.z, bv.z) && v.yhat === bv.yhat && v.updated === bv.updated, 'trainLog: visit');
                t.ok(near(v.wBefore[0], bv.before[0]) && near(v.wBefore[1], bv.before[1]) && near(v.bBefore, bv.before[2]), 'trainLog: weights before');
                t.ok(near(v.wAfter[0], bv.after[0]) && near(v.wAfter[1], bv.after[1]) && near(v.bAfter, bv.after[2]), 'trainLog: weights after');
            });
        });
        if (useBias) {
            t.ok(a.converged, `trainLog ${seed}: separable data converges (η ${eta})`);
            t.ok(wrongCount(pts, a.w, a.b) === 0, 'trainLog: converged line classifies every point');
        }
    }
}

// ── 3. the widest-margin line ───────────────────────────
const svmSets = [];
const tours = SEEDS.slice(0, 60).map(s => m.tourData(s));
tours.forEach(tr => svmSets.push(tr.pts));
for (let s = 1; s <= m.STUDY_RUNS; s++) svmSets.push(m.separable(1000 + s, 20, 0.08).pts);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-svm-'));
fs.writeFileSync(path.join(tmp, 'sets.json'), JSON.stringify(svmSets));
execFileSync('python', [path.join(here, 'pc_svm.py'), path.join(tmp, 'sets.json'), path.join(tmp, 'out.json')]);
const svm = JSON.parse(fs.readFileSync(path.join(tmp, 'out.json'), 'utf8'));
let worstMm = 0;
svmSets.forEach((pts, i) => {
    const mm = m.maxMargin(pts);
    worstMm = Math.max(worstMm, Math.abs(mm.m - svm[i].m) / svm[i].m);
    t.ok(Math.abs(mm.m - svm[i].m) <= 1e-5 * svm[i].m + 1e-7, () => `maxMargin set ${i}: ${mm.m} vs SVC ${svm[i].m}`);
    // The returned line really has that margin.
    const dmin = Math.min(...pts.map(p => (2 * p.y - 1) * (mm.u[0] * p.x[0] + mm.u[1] * p.x[1] - mm.c)));
    t.ok(near(dmin, mm.m, 1e-9), 'maxMargin: line achieves its margin');
    // marginOf against a direct computation, for the SVC's own line.
    const w = svm[i].w, b = svm[i].b;
    const direct = Math.min(...pts.map(p => (2 * p.y - 1) * (w[0] * p.x[0] + w[1] * p.x[1] + b))) / Math.hypot(...w);
    t.ok(near(m.marginOf(pts, w, b), direct, 1e-8), "marginOf: direct");
    t.ok(Math.abs(direct - svm[i].m) < 1e-4 * svm[i].m, 'SVC line: geometric margin equals 1/‖w‖');
});

// ── 4. the guided tour ──────────────────────────────────
const prompts = [];
const askCounts = [];
let stepsChecked = 0;
for (const seed of SEEDS) {
    const tour = m.tourData(seed);
    t.ok(tour !== null, `tourData ${seed}: found`);
    if (!tour) continue;
    const ref = perceptron(tour.pts, tour.w0, 0, m.ETA, m.MAX_EPOCHS);
    const ex = exactPerceptron(tour.pts, tour.w0, m.ETA, m.MAX_EPOCHS);
    const pageDecisions = tour.log.epochs.flatMap(e => e.visits.map(v => v.yhat));
    t.ok(ex.decisions.length === pageDecisions.length && ex.decisions.every((d, i) => d === pageDecisions[i]), `tour ${seed}: decisions equal exact integer arithmetic`);
    const pos = tour.pts.filter(p => p.y).length;
    t.ok(ref.converged && ref.epochs[0].mistakes >= 3 && ref.epochs[0].mistakes <= 6 && ref.epochs.length >= 3 && ref.epochs.length <= 8, `tour ${seed}: shape`);
    t.ok(pos >= 3 && pos <= m.N_TOUR - 3 && Math.hypot(...tour.w0) >= 0.3 && tour.b0 === 0, `tour ${seed}: class balance and start`);
    t.ok(m.boundarySegment(tour.w0, 0) && m.boundarySegment(ref.end.slice(0, 2), ref.end[2]), `tour ${seed}: lines visible`);
    t.ok(JSON.stringify(m.tourData(seed)) === JSON.stringify(tour), 'tourData: deterministic');

    const steps = m.generateSteps(seed);
    const acts = steps.map(s => s.act);
    t.ok(acts.every((a, i) => i === 0 || a >= acts[i - 1]) && [1, 2, 3, 4, 5].every(a => acts.includes(a)), `tour ${seed}: acts in order`);
    t.ok(acts.filter(a => a === 1).length === 3 && acts.filter(a => a === 2).length === m.N_TOUR + 1, 'tour: acts 1 and 2 sizes');
    t.ok(acts.filter(a => a === 3).length === ref.epochs.length - 1 && acts.filter(a => a === 4).length === 3 && acts.filter(a => a === 5).length === 2, 'tour: acts 3–5 sizes');
    for (const [i, s] of steps.entries()) {
        stepsChecked++;
        t.ok(clean(s.explanation) && s.explanation.length > 40, () => `tour ${seed} step ${i}: clean text: ${s.explanation}`);
        t.ok(s.actName === m.ACTS[s.act - 1].label, 'tour: act name');
        for (const pending of [false, true]) {
            const fm = m.formulaFor(s, pending);
            t.ok(clean(fm), () => `formula ${seed}/${i}: ${fm}`);
            if (pending) t.ok(!fm.includes('Rightarrow'), 'formula hides ŷ while a prompt is pending');
        }
    }

    // act 1
    const [s0, s1, s2] = steps;
    const w0t = s0.explanation.match(/starts with w = \((\S+), (\S+)\) and b = (\S+)\./);
    t.ok(w0t && num(w0t[1]) === tour.w0[0] && num(w0t[2]) === tour.w0[1] && num(w0t[3]) === 0, `tour ${seed}: start weights quoted`);
    const p0 = tour.pts[0], z0 = tour.w0[0] * p0.x[0] + tour.w0[1] * p0.x[1];
    const z0t = s1.explanation.match(/= (\S+), so the perceptron answers (\d)/);
    t.ok(z0t && z0t[1] === fz(z0) && Number(z0t[2]) === (z0 >= 0 ? 1 : 0), `tour ${seed}: worked z`);
    t.ok(s1.explanation.includes(`The point is ${colour(p0.y)}, so that is ${(z0 >= 0 ? 1 : 0) === p0.y ? 'right' : 'wrong'}`), 'tour: worked verdict');
    const w0n = wrongCount(tour.pts, tour.w0, 0);
    t.ok(w0n === m.N_TOUR ? s2.explanation.includes(`all ${m.N_TOUR} points are on the wrong side`) : s2.explanation.includes(`${w0n} of the ${m.N_TOUR} points are on the wrong side`), `tour ${seed}: wrong count at start`);

    // act 2: every visit of epoch 1
    const visits = steps.filter(s => s.act === 2 && s.visit);
    const e1 = ref.epochs[0].visits;
    t.ok(visits.length === m.N_TOUR, 'act 2: one step per point');
    visits.forEach((s, k) => {
        const v = e1[k], p = tour.pts[k];
        t.ok(s.focus === k && near(s.w[0], v.before[0]) && near(s.w[1], v.before[1]) && near(s.b, v.before[2]), `act 2 ${seed}/${k}: weights before the visit`);
        t.ok(s.explanation.endsWith(`Next: point ${k + 1} at (${f2(p.x[0], 1)}, ${f2(p.x[1], 1)}), which is ${colour(p.y)}.`), 'act 2: next point quoted');
        const tail = s.explanation.slice(s.explanation.indexOf('Next:'));
        t.ok(!/mistake|right|update|nothing/.test(tail), 'act 2: the asked point\'s outcome is not in the text');
        if (k > 0) {
            const pv = e1[k - 1], q = tour.pts[k - 1];
            if (pv.updated) {
                const mt = s.explanation.match(/^Point (\d+) was (\w+) but scored z = (\S+), a mistake\. The rule adds η\(y − ŷ\)·x = 0\.5 × (\S+) × \((\S+), (\S+)\) to w and (\S+) to b: w is now \((\S+), (\S+)\), b = (\S+)\. /);
                t.ok(mt && Number(mt[1]) === k && mt[2] === colour(q.y) && mt[3] === fz(pv.z), () => `act 2 ${seed}/${k}: mistake sentence ${s.explanation}`);
                if (mt) {
                    t.ok(num(mt[4].replace(/[()]/g, '')) === q.y - pv.yhat && num(mt[5]) === q.x[0] && num(mt[6]) === q.x[1] && num(mt[7]) === m.ETA * (q.y - pv.yhat), 'act 2: update quoted');
                    t.ok(mt[8] === f2(pv.after[0]) && mt[9] === f2(pv.after[1]) && mt[10] === f2(pv.after[2]), 'act 2: new weights quoted');
                }
            } else {
                t.ok(s.explanation.startsWith(`Point ${k} scored z = ${fz(pv.z)} and is ${colour(q.y)}: right, so nothing changes. `), () => `act 2 ${seed}/${k}: right sentence ${s.explanation}`);
            }
        }
        // the prompt
        const next = steps[steps.indexOf(s) + 1];
        const pr = m.predictFor(s, next);
        t.ok(Boolean(pr) === s.ask, 'predict: asked exactly on ask steps');
        if (k === 0) t.ok(!s.ask, 'predict: never asks about the worked example');
        if (pr) {
            const truth = v.updated ? 0 : 1;
            t.ok(pr.correct === truth, `predict ${seed}/${k}: matches the independent perceptron`);
            const moved = !(near(next.w[0], s.w[0]) && near(next.w[1], s.w[1]) && near(next.b, s.b));
            t.ok(moved === (pr.correct === 0), 'predict: matches what the next step does');
            t.ok(pr.options.length === 2 && new Set(pr.options).size === 2, 'predict: distinct options');
            t.ok([pr.question, pr.because, ...pr.options].every(clean), 'predict: clean strings');
            t.ok(pr.because.includes(`z = ${fz(v.z)}`), 'predict: because quotes z');
            prompts.push({ ...pr, k, y: p.y, seed, onShaded: v.yhat === 1 });
        }
    });
    const tourPrompts = prompts.filter(p => p.seed === seed);
    t.ok(tourPrompts.length >= 3 || tourPrompts.length === steps.filter(s => s.act === 2 && s.visit && s.focus > 0).length, `tour ${seed}: at least three prompts`);
    askCounts.push(tourPrompts.length);
    const end1 = steps.find(s => s.act === 2 && s.epochEnd === 1);
    t.ok(end1.explanation.includes(`End of epoch 1: ${ref.epochs[0].mistakes} mistakes, so ${ref.epochs[0].mistakes} updates.`), 'act 2: epoch-1 count');
    const lastV = e1[m.N_TOUR - 1];
    if (lastV.updated) t.ok(end1.explanation.includes(`scored z = ${fz(lastV.z)}, a mistake, so w is now (${f2(lastV.after[0])}, ${f2(lastV.after[1])}) and b = ${f2(lastV.after[2])}.`), 'act 2: last visit quoted');
    else t.ok(end1.explanation.includes(`scored z = ${fz(lastV.z)} and is ${colour(tour.pts[m.N_TOUR - 1].y)}: right.`), 'act 2: last visit quoted');

    // act 3: one step per later epoch
    steps.filter(s => s.act === 3).forEach((s, i) => {
        const ep = ref.epochs[i + 1];
        t.ok(s.epochEnd === i + 2 && near(s.w[0], ep.end[0]) && near(s.w[1], ep.end[1]) && near(s.b, ep.end[2]), `act 3 ${seed}: weights after epoch ${i + 2}`);
        const which = ep.visits.filter(v => v.updated).map(v => v.k + 1);
        if (ep.mistakes === 0) t.ok(s.done && s.explanation.startsWith(`Epoch ${i + 2}: no mistakes`), 'act 3: clean epoch ends it');
        else if (ep.mistakes === 1) t.ok(s.explanation.startsWith(`Epoch ${i + 2}: one mistake (point ${which[0]}), so one update.`), () => `act 3: one mistake ${s.explanation}`);
        else t.ok(s.explanation.startsWith(`Epoch ${i + 2}: ${ep.mistakes} mistakes (points ${which.join(', ')}), so ${ep.mistakes} updates.`), () => `act 3: mistakes ${s.explanation}`);
        if (ep.mistakes) {
            const wn = wrongCount(tour.pts, ep.end.slice(0, 2), ep.end[2]);
            t.ok(wn === 0 ? s.explanation.includes('every point is on its own side — but') : s.explanation.includes(`${wn} point${wn === 1 ? ' is' : 's are'} still on the wrong side`), 'act 3: wrong count');
            t.ok(s.explanation.includes(`Now w = (${f2(ep.end[0])}, ${f2(ep.end[1])}), b = ${f2(ep.end[2])}`), 'act 3: weights quoted');
        }
    });

    // act 5: margins
    const [m1] = steps.filter(s => s.act === 5);
    const mm = m.maxMargin(tour.pts), mp = m.marginOf(tour.pts, ref.end.slice(0, 2), ref.end[2]);
    t.ok(mp > 0.02 && mp <= mm.m * (1 + 1e-5), `tour ${seed}: perceptron margin positive and within the best`);
    t.ok(m1.explanation.includes(`Its nearest point is ${f2(mp, 3)} away`) && m1.explanation.includes(`${f2(mm.m, 3)} on each side`), 'act 5: margins quoted');
    if (mp < mm.m * 0.999) t.ok(m1.explanation.includes(`${Math.round((100 * mp) / mm.m)}% of the margin`), 'act 5: ratio quoted');
}

// ── 5. XOR ─────────────────────────────────────────────
const xr = perceptron(m.XOR_PTS, [0, 0], 0, m.ETA, 1000);
t.ok(!xr.converged && xr.epochs.length === 1000, 'XOR: never converges in 1,000 epochs');
t.ok(xr.epochs[0].mistakes === 3 && xr.epochs.slice(1).every(e => e.mistakes === 4), 'XOR: 3 then 4, 4, 4, …');
t.ok(xr.epochs.every(e => near(e.end[0], 0.3) && near(e.end[1], 0.3) && near(e.end[2], 0.5)), 'XOR: every epoch ends at w = (0.3, 0.3), b = 0.5');
t.ok(m.maxMargin(m.XOR_PTS).m < -0.3, 'XOR: no separating line (best margin negative)');
const xs = m.generateSteps(m.DEFAULT_SEED).filter(s => s.act === 4);
t.ok(xs[0].explanation.includes('makes 3 mistakes and ends at w = (0.30, 0.30), b = 0.50'), 'XOR act: epoch 1 quoted');
t.ok(xs[1].explanation.includes('Epoch 2 makes 4 mistakes') && xs[1].explanation.includes('4 mistakes in each of epochs 2 to 6'), 'XOR act: later epochs quoted');

// ── 6. the margin study, replayed ───────────────────────
const study = m.marginStudy();
const ratios = [];
let accP = 0, accM = 0, better = 0, worse = 0;
for (let s = 1; s <= m.STUDY_RUNS; s++) {
    const { pts, u, c } = m.separable(1000 + s, 20, 0.08);
    const r = perceptron(pts, [0, 0], 0, 1, 1000);
    t.ok(r.converged, `study ${s}: converges`);
    const ex = exactPerceptron(pts, [0, 0], 1, 1000);
    const pg = m.trainLog(pts, [0, 0], 0, 1, 1000).epochs.flatMap(e => e.visits.map(v => v.yhat));
    t.ok(ex.decisions.length === pg.length && ex.decisions.every((d, i) => d === pg[i]), `study ${s}: decisions equal exact integer arithmetic`);
    const sv = svm[60 + s - 1];
    const w = r.end.slice(0, 2), b = r.end[2];
    ratios.push((Math.min(...pts.map(p => (2 * p.y - 1) * (w[0] * p.x[0] + w[1] * p.x[1] + b))) / Math.hypot(...w)) / sv.m);
    const g = createRng(77 + s);
    let a = 0, am = 0, n = 0;
    while (n < 2000) {
        const x = [g.next() * 2 - 1, g.next() * 2 - 1];
        const d = u[0] * x[0] + u[1] * x[1] - c;
        if (Math.abs(d) < 0.08) continue;
        const y = d > 0 ? 1 : 0;
        n++;
        if ((w[0] * x[0] + w[1] * x[1] + b >= 0 ? 1 : 0) === y) a++;
        if ((sv.w[0] * x[0] + sv.w[1] * x[1] + sv.b >= 0 ? 1 : 0) === y) am++;
    }
    accP += a / n; accM += am / n;
    if (am > a) better++; else if (am < a) worse++;
}
const sorted = [...ratios].sort((x, y) => x - y);
const median = (sorted[99] + sorted[100]) / 2;
t.ok(Math.abs(study.median - median) < 1e-4, `study: median ${study.median} vs ${median}`);
t.ok(study.under50 === ratios.filter(r => r < 0.5).length, `study: under half ${study.under50} vs ${ratios.filter(r => r < 0.5).length}`);
t.ok(near(study.accP, accP / m.STUDY_RUNS, 1e-12), 'study: perceptron accuracy');
t.ok(Math.abs(study.accM - accM / m.STUDY_RUNS) < 2e-4, `study: max-margin accuracy ${study.accM} vs SVC ${accM / m.STUDY_RUNS}`);
t.ok(Math.abs(study.mmBetter - better) <= 3 && Math.abs(study.mmWorse - worse) <= 3, `study: better/worse ${study.mmBetter}/${study.mmWorse} vs SVC ${better}/${worse}`);
t.ok(study.accM > study.accP && study.mmBetter > 2 * study.mmWorse && study.median < 0.5, 'study: supports the misconception card');
t.ok(layoutSrc.includes(`median ${Math.round(study.median * 100)}% of the widest possible margin`), 'layout: quoted median');

// ── 7. the lab ─────────────────────────────────────────
const SLIDER = Array.from({ length: 51 }, (_, i) => 10 ** (-1.5 + i * 0.05));
const ETAS = [SLIDER[0], SLIDER[10], SLIDER[30], SLIDER[36], SLIDER[40], SLIDER[50], 0.5];
let invariantRuns = 0, invariantSame = 0;
function runLab(pts, bias) {
    const st = m.labStart();
    const hist = [];
    for (let i = 0; i < pts.length * (m.MAX_EPOCHS + 2) && !st.done; i++) { const r = m.labVisit(st, pts, bias); if (r) hist.push(r); }
    return { st, hist };
}
for (const seed of SEEDS.slice(0, 50)) {
    for (const kind of ['separable', 'offset', 'overlap', 'xor']) {
        const pts = m.labPoints(kind, seed);
        t.ok(pts.length === m.LAB_N && pts.every(p => oneDecimal(p.x[0]) && oneDecimal(p.x[1]) && Math.abs(p.x[0]) <= 1 && Math.abs(p.x[1]) <= 1 && (p.y === 0 || p.y === 1)), `lab ${kind} ${seed}: points`);
        t.ok(JSON.stringify(m.labPoints(kind, seed)) === JSON.stringify(pts), 'lab: deterministic');
        const sepM = m.maxMargin(pts).m;
        if (kind === 'xor') t.ok(pts.every(p => p.x[0] !== 0 && p.x[1] !== 0 && p.y === (p.x[0] * p.x[1] < 0 ? 1 : 0)), 'lab xor: labels');
        if (kind === 'separable' || kind === 'offset') t.ok(sepM > 0, `lab ${kind} ${seed}: separable`);
        if (kind === 'overlap' || kind === 'xor') t.ok(sepM < 0, `lab ${kind} ${seed}: not separable`);
        if (kind === 'offset') t.ok(pts.some(p => p.x[0] === 0.3 && p.x[1] === 0.3 && p.y === 0) && pts.some(p => p.x[0] === 0.7 && p.x[1] === 0.7 && p.y === 1), 'lab offset: the pair on one ray');
        // The lab keeps η-free sums u, c (the η = 1 run) and shows w = ηu, b = ηc.
        const base = runLab(pts, true);
        const ref = perceptron(pts, [0, 0], 0, 1, m.MAX_EPOCHS);
        const ex = exactPerceptron(pts, [0, 0], 1, m.MAX_EPOCHS);
        t.ok(near(ex.end[0], base.st.u[0], 1e-9) && near(ex.end[1], base.st.u[1], 1e-9) && near(ex.end[2], base.st.c, 1e-9), `lab ${kind} ${seed}: equals exact integer arithmetic`);
        t.ok(base.hist.length === ref.epochs.length && base.hist.every((h, i) => h.mistakes === ref.epochs[i].mistakes && h.epoch === i + 1 && h.loss === h.mistakes), `lab ${kind} ${seed}: labVisit matches the perceptron`);
        t.ok(near(base.st.u[0], ref.end[0]) && near(base.st.u[1], ref.end[1]) && near(base.st.c, ref.end[2]), 'lab: final weights');
        const conv = base.hist[base.hist.length - 1].mistakes === 0;
        t.ok(conv === (kind === 'separable' || kind === 'offset'), `lab ${kind} ${seed}: converges only when separable (${base.hist.length} epochs)`);
        if (!conv) t.ok(base.hist.length === m.MAX_EPOCHS && base.st.done, 'lab: gives up after MAX_EPOCHS');
        if (kind === 'offset') {
            const nb = runLab(pts, false);
            t.ok(nb.st.done && nb.hist.length === m.MAX_EPOCHS && nb.hist.every(h => h.mistakes > 0) && nb.st.c === 0, `lab offset ${seed}: no bias never converges`);
        }
        // The slider's claim, against a perceptron that really uses η: from w = 0 the
        // mistakes and epochs are the same, whatever the data.
        for (const eta of ETAS) {
            const r = perceptron(pts, [0, 0], 0, eta, m.MAX_EPOCHS);
            const same = r.epochs.length === ref.epochs.length && r.epochs.every((e, i) => e.mistakes === ref.epochs[i].mistakes);
            invariantRuns++;
            if (same) invariantSame++;
            t.ok(same, () => `lab ${kind} ${seed}: η ${eta} changes the run`);
            const wl = [eta * base.st.u[0], eta * base.st.u[1]], bl = eta * base.st.c;
            t.ok(pts.every(p => m.out(wl, bl, p.x) === m.out(base.st.u, base.st.c, p.x)), 'lab: scaling by η keeps every decision');
        }
    }
}

// ── 8. geometry ─────────────────────────────────────────
const g = createRng(99);
const [lo, hi] = m.RANGE;
for (let i = 0; i < 400; i++) {
    const w = [g.normal(0, 1), g.normal(0, 1)], b = g.normal(0, 0.8);
    const poly = m.yesRegion(w, b);
    const area = Math.abs(poly.reduce((s, p, j) => { const q = poly[(j + 1) % poly.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
    let inside = 0;
    const N = 300;
    for (let a = 0; a < N; a++) for (let c = 0; c < N; c++) {
        const x = lo + (a + 0.5) * (hi - lo) / N, y = lo + (c + 0.5) * (hi - lo) / N;
        if (w[0] * x + w[1] * y + b >= 0) inside++;
    }
    const truth = inside / (N * N) * (hi - lo) ** 2;
    t.ok(Math.abs(area - truth) < 0.03, () => `yesRegion ${i}: area ${area} vs grid ${truth}`);
    t.ok(poly.every(p => w[0] * p[0] + w[1] * p[1] + b >= -1e-9 && p[0] >= lo - 1e-9 && p[0] <= hi + 1e-9 && p[1] >= lo - 1e-9 && p[1] <= hi + 1e-9), 'yesRegion: vertices on the yes side, in the square');
    const seg = m.boundarySegment(w, b);
    if (seg) t.ok(seg.every(p => Math.abs(w[0] * p[0] + w[1] * p[1] + b) < 1e-9 && p[0] >= lo - 1e-9 && p[0] <= hi + 1e-9 && p[1] >= lo - 1e-9 && p[1] <= hi + 1e-9), 'boundarySegment: on the line, in the square');
    t.ok(Boolean(seg) === (truth > 1e-3 && truth < (hi - lo) ** 2 - 1e-3) || Math.min(truth, (hi - lo) ** 2 - truth) < 0.05, 'boundarySegment: present iff the line crosses the square');
}

// ── 9. quiz and code ────────────────────────────────────
t.ok(near(2 * 0.5 + -1 * 2 + 0.5, -0.5), 'quiz 1: z = −0.5');
const code = src.match(/const codeExample = `([\s\S]*?)`;/)[1];
const lines = code.split('\n');
const callAt = lines.findIndex(l => l.startsWith('perceptron(X, y'));
const program = lines.slice(0, callAt + 1).join('\n');
const expected = lines.slice(callAt + 1).map(l => l.replace(/^# /, '').split(/\s{3,}/)[0].trim()).filter(Boolean);
fs.writeFileSync(path.join(tmp, 'snippet.py'), program);
const got = execFileSync('python', [path.join(tmp, 'snippet.py')], { encoding: 'utf8' }).trim().split(/\r?\n/).map(s => s.trim());
t.ok(got.length === expected.length && got.every((l, i) => l === expected[i]), () => `snippet output\n${got.join('\n')}\nvs\n${expected.join('\n')}`);

// ── report ─────────────────────────────────────────────
const prev = new Map();
const bal = balance(prompts, {
    'always yes': () => 0,
    'always no': () => 1,
    'orange point → yes': p => (p.y ? 0 : 1),
    'first half of the epoch → yes': p => (p.k < m.N_TOUR / 2 ? 0 : 1),
    'opposite of last answer': p => { const last = prev.get(p.seed); const r = last === undefined ? 0 : 1 - last; prev.set(p.seed, p.correct); return r; },
});
const bal2 = balance(prompts, { 'shaded side vs colour (the real rule)': p => ((p.onShaded ? 1 : 0) !== p.y ? 0 : 1) });
console.log(bal.text);
console.log(`(control) ${bal2.text.split('; ').pop()}`);
console.log(`max-margin vs SVC worst relative error ${worstMm.toExponential(2)}; η invariance of a real-η perceptron ${invariantSame}/${invariantRuns}; prompts per tour ${Math.min(...askCounts)}–${Math.max(...askCounts)} (mean ${(askCounts.reduce((a, b) => a + b, 0) / askCounts.length).toFixed(2)}); steps checked ${stepsChecked}`);
console.log(`study: median ${(study.median * 100).toFixed(1)}%, under half ${study.under50}/${study.runs}, accuracy ${(study.accP * 100).toFixed(2)}% vs ${(study.accM * 100).toFixed(2)}%, better ${study.mmBetter} worse ${study.mmWorse}`);
fs.rmSync(tmp, { recursive: true, force: true });
t.done();
