// k-Nearest Neighbours — property suite.
// Ground truth: distances recomputed by hand, neighbour order by an
// independent stable sort, votes recounted with an explicit tally and
// tie-break, accuracies recounted query by query, standardisation from
// first principles, the dimension studies replayed, and every claim in the
// step text checked against the step's own data.
import { loadPage, counter, clean, balance } from './_slice.mjs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const root = process.argv[2];
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);
const { makeDataset } = await import(pathToFileURL(path.join(root, 'lib/ml/datasets.js')).href);
const m = await loadPage(root, 'app/machine-learning/k-nearest-neighbors/page.js', {
    libs: { 'lib/random.js': ['createRng', 'randomSeed'], 'lib/ml/datasets.js': ['makeDataset'] },
    exports: ['makeData', 'classCount', 'dist', 'neighbours', 'vote', 'accuracies', 'accuracy', 'standardScale', 'pickQueries', 'concentration',
        'noiseFeatureAccuracy', 'overfitStudy', 'generateSteps', 'predictFor', 'formulaFor',
        'N_TRAIN', 'N_VAL', 'K_STEPS', 'K_MAX', 'UNIT_SCALE', 'DIMS', 'NOISE_FEATURES', 'STUDY_K', 'CLASS_NAMES', 'RANKS_SHOWN'],
});
const t = counter('k-nearest-neighbors');
const avg = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const pctOf = (v) => `${Math.round(v * 100)}%`;

// Independent k-NN.
const d2 = (a, b, s = [1, 1]) => ((a.x - b.x) * s[0]) ** 2 + ((a.y - b.y) * s[1]) ** 2;
function order(pts, q, s) {
    const idx = pts.map((_, i) => i);
    // insertion sort: stable, ties by index
    for (let i = 1; i < idx.length; i++) {
        const v = idx[i]; let j = i - 1;
        while (j >= 0 && (d2(pts[idx[j]], q, s) > d2(pts[v], q, s) || (d2(pts[idx[j]], q, s) === d2(pts[v], q, s) && idx[j] > v))) { idx[j + 1] = idx[j]; j--; }
        idx[j + 1] = v;
    }
    return idx;
}
function knn(pts, q, k, s, classes) {
    const o = order(pts, q, s).slice(0, k);
    const tally = new Array(classes).fill(0);
    for (const i of o) tally[pts[i].label]++;
    const top = Math.max(...tally);
    let winner = -1;
    for (const i of o) if (tally[pts[i].label] === top) { winner = pts[i].label; break; }
    return { tally, winner };
}
const acc = (tr, te, k, s = [1, 1]) => {
    const classes = Math.max(...tr.map(p => p.label)) + 1;
    return te.filter(q => knn(tr, q, Math.min(k, tr.length), s, classes).winner === q.label).length / te.length;
};

const rng = createRng(2027);
const SEEDS = [3, ...Array.from({ length: 40 }, () => rng.int(1, 1e9))];

// 1. Data and the primitives.
for (const seed of SEEDS.slice(0, 15)) {
    for (const kind of ['moons', 'circles', 'xor', 'blobs']) {
        const data = m.makeData(seed, kind);
        const ref = makeDataset(kind, { n: m.N_TRAIN, noise: 0.25, seed });
        t.ok(data.train.length === m.N_TRAIN && data.val.length === m.N_VAL, `${kind}: sizes`);
        t.ok(data.train.every((p, i) => p.x === ref.X[i][0] && p.y === ref.X[i][1] && p.label === ref.y[i]), `${kind}: training points copied`);
        t.ok(m.classCount(data.train) === (kind === 'blobs' ? 3 : 2), `${kind}: class count`);
        const qrng = createRng(seed);
        for (let r = 0; r < 6; r++) {
            const q = { x: qrng.next() * 2.6 - 1.3, y: qrng.next() * 2.6 - 1.3 };
            const s = qrng.chance(0.5) ? [1, 1] : [qrng.next() * 10 + 0.1, qrng.next() * 3 + 0.1];
            const nb = m.neighbours(data.train, q, s);
            const want = order(data.train, q, s);
            t.ok(nb.every((n, i) => n.i === want[i]), `${kind}: neighbour order`);
            t.ok(nb.every(n => Math.abs(n.d - Math.sqrt(d2(data.train[n.i], q, s))) < 1e-12), `${kind}: distances`);
            for (const k of [1, 2, 3, 4, 5, 8, 15, 40]) {
                const v = m.vote(data.train, nb, k, m.classCount(data.train));
                const w = knn(data.train, q, k, s, m.classCount(data.train));
                t.ok(v.winner === w.winner && v.counts.every((c, i) => c === w.tally[i]), () => `${kind} k ${k}: vote`);
                t.ok(v.counts.reduce((a, b) => a + b, 0) === k, 'votes sum to k');
                t.ok(v.tie === (v.counts.filter(c => c === Math.max(...v.counts)).length > 1), 'tie flag');
            }
        }
        // Accuracies by k, once per query, equal the slow recount.
        const ks = [1, 3, 7, 39];
        const fast = m.accuracies(data.train, data.val.slice(0, 80), ks);
        ks.forEach((k, j) => t.ok(Math.abs(fast[j] - acc(data.train, data.val.slice(0, 80), k)) < 1e-12, () => `${kind} k ${k}: accuracy`));
        t.ok(m.accuracy(data.train, data.train, 1) === 1, `${kind}: k = 1 is perfect on its own points (no duplicates)`);
        // Standardisation: 1/population sd, and invariant to rescaling a feature.
        const sd = (a) => { const mu = avg(a); return Math.sqrt(avg(a.map(v => (v - mu) ** 2))); };
        const sc = m.standardScale(data.train);
        t.ok(Math.abs(sc[0] - 1 / sd(data.train.map(p => p.x))) < 1e-12 && Math.abs(sc[1] - 1 / sd(data.train.map(p => p.y))) < 1e-12, 'standard scale');
        const stretched = data.train.map(p => ({ ...p, x: p.x * 10 }));
        const sc2 = m.standardScale(stretched);
        t.ok(Math.abs(sc2[0] * 10 - sc[0]) < 1e-9 && Math.abs(sc2[1] - sc[1]) < 1e-12, 'standardising undoes units');
    }
}

// 2. Prompt queries: k ∈ {3, 5}, not unanimous, not tied, ≥ 0.05 from the data, balanced winners.
let allPrompts = [];
const nearestPick = [];
const sevenMajority = [];
for (let seed = 1; seed <= 300; seed++) {
    const data = m.makeData(seed);
    const qs = m.pickQueries(data.train, seed);
    t.ok(qs.length >= 2 && qs.length % 2 === 0, `seed ${seed}: an even number of queries`);
    t.ok(qs.filter(q => q.winner === 0).length === qs.filter(q => q.winner === 1).length, `seed ${seed}: balanced winners`);
    for (const q of qs) {
        const o = order(data.train, q.q, [1, 1]);
        t.ok(Math.sqrt(d2(data.train[o[0]], q.q)) >= 0.05, 'query not on a training point');
        const w = knn(data.train, q.q, q.k, [1, 1], 2);
        t.ok([3, 5].includes(q.k) && w.winner === q.winner && Math.max(...w.tally) < q.k && w.tally[0] !== w.tally[1], `seed ${seed}: query vote`);
        t.ok(q.nearest === data.train[o[0]].label, 'nearest recorded');
        nearestPick.push(q.nearest === q.winner);
        const seven = knn(data.train, q.q, m.RANKS_SHOWN, [1, 1], 2);
        sevenMajority.push(seven.winner === q.winner);
    }
}

// 3. Steps: text, prompts, and claims.
const strategyInput = [];
let movedZero = 0, kSensitive = 0;
for (const seed of SEEDS) {
    const steps = m.generateSteps(seed);
    const data = m.makeData(seed);
    t.ok(steps.length > 12, 'enough steps');
    for (const [i, s] of steps.entries()) {
        t.ok(clean(s.explanation) && s.explanation.length > 30, () => `seed ${seed} step ${i}: explanation`);
        t.ok(clean(m.formulaFor(s)), () => `seed ${seed} step ${i}: formula`);
        t.ok(!/\\(frac|sqrt|times)/.test(s.explanation), 'no LaTeX in explanations');
        t.ok(!/- -/.test(m.formulaFor(s)), 'no double minus in formulas');
        const p = m.predictFor(s, steps[i + 1]);
        if (s.askVote) {
            t.ok(p, `seed ${seed} step ${i}: picture step asks`);
            const next = steps[i + 1];
            const w = knn(data.train, s.query, s.k, [1, 1], 2);
            t.ok(p.correct === w.winner && next.winner === w.winner, () => `seed ${seed}: prompt answer is the recount`);
            t.ok(next.k === s.k && next.query === s.query, 'reveal shows the same query');
            t.ok(new Set(p.options).size === p.options.length && p.options.every(clean), 'option labels');
            t.ok(clean(p.question) && clean(p.because), 'prompt text');
            const o = order(data.train, s.query, [1, 1]);
            allPrompts.push(p);
            strategyInput.push({ p, nearest: data.train[o[0]].label, seven: knn(data.train, s.query, m.RANKS_SHOWN, [1, 1], 2).winner, three: knn(data.train, s.query, 3, [1, 1], 2).winner, five: knn(data.train, s.query, 5, [1, 1], 2).winner });
            t.ok(s.explanation.includes(`k = ${s.k}`), 'picture names k');
            t.ok(!/called|blue\.|orange\./.test(s.explanation), 'picture step does not give the answer away');
        } else t.ok(p === null, `seed ${seed} step ${i}: only picture steps ask`);
        // First query's distance claims.
        if (s.act === 1 && s.ranks) {
            const o = order(data.train, s.query, [1, 1]);
            t.ok(s.explanation.includes(Math.sqrt(d2(data.train[o[0]], s.query)).toFixed(3)), 'nearest distance quoted');
            t.ok(s.explanation.includes(Math.sqrt(d2(data.train[o[m.RANKS_SHOWN - 1]], s.query)).toFixed(3)), 'seventh distance quoted');
        }
        if (s.votes) {
            const w = knn(data.train, s.query, s.k, [1, 1], 2);
            t.ok(s.votes.every((c, j) => c === w.tally[j]), 'reveal counts');
            const o = order(data.train, s.query, [1, 1]);
            const otherK = 8 - s.k;
            const flipsNearest = data.train[o[0]].label !== s.winner, flipsOther = knn(data.train, s.query, otherK, [1, 1], 2).winner !== s.winner;
            t.ok(s.explanation.includes('k = 1 ') || s.explanation.includes('k = 1 or') ? flipsNearest : !flipsNearest, 'flip remark matches the nearest point');
            t.ok(s.explanation.includes(`With k = ${otherK}`) || s.explanation.includes(`or k = ${otherK}`) ? flipsOther : !flipsOther, 'flip remark matches the other k');
            if (flipsOther) kSensitive++;
        }
        if (s.accs && s.act === 3 && s.accs.train !== undefined) {
            t.ok(s.accs.train === 1 && Math.abs(s.accs.val - acc(data.train, data.val, 1)) < 1e-12, 'act 3 accuracies');
        }
        if (s.kCurve) {
            for (const r of s.kCurve.filter((_, j) => j % 4 === 0)) t.ok(Math.abs(r.val - acc(data.train, data.val, r.k)) < 1e-12 && Math.abs(r.train - acc(data.train, data.train, r.k)) < 1e-12, 'k curve');
            const best = Math.max(...s.kCurve.map(r => r.val));
            if (s.bestK) {
                t.ok(s.kCurve.find(r => r.k === s.bestK).val === best, 'best k is the highest validation');
                t.ok(s.kCurve.find(r => r.val === best).k === s.bestK, 'best k is the smallest such k');
            }
            if (s.k === m.K_MAX) {
                const tallies = new Set(data.val.map(q => knn(data.train, q, m.K_MAX, [1, 1], 2).tally.slice().sort((a, b) => b - a).join(' to ')));
                t.ok(s.explanation.includes('20 to 19') === (tallies.size === 1 && tallies.has('20 to 19')), 'k = 39 tally claim');
                t.ok(s.accs.val < best, 'k = 39 is below the best');
            }
        }
        if (s.act === 5) {
            const bestK = steps.find(x => x.bestK).bestK;
            t.ok(s.k === bestK, 'units act uses the best k');
            const want = acc(data.train, data.val, bestK, s.scale);
            t.ok(Math.abs(s.accs.val - want) < 1e-12, 'units accuracy');
            t.ok(s.explanation.includes(pctOf(want)), 'units accuracy quoted');
            if (s.scale[0] === m.UNIT_SCALE) {
                const a = order(data.train, s.query, [1, 1]).slice(0, bestK), b = order(data.train, s.query, s.scale).slice(0, bestK);
                const moved = a.filter(i => !b.includes(i)).length;
                if (moved === 0) movedZero++;
                t.ok(moved === 0 ? s.explanation.includes('happen to survive') : s.explanation.includes(`${moved} of the star's ${bestK} neighbours change`), 'moved count');
            }
        }
        if (s.extra) {
            t.ok(s.extra[0].m === 0 && Math.abs(s.extra[0].acc - acc(data.train, data.val, m.STUDY_K)) < 1e-12, 'no noise features = plain accuracy');
        }
    }
    t.ok(steps.filter(s => s.askVote).length >= 2, 'at least two prompts');
}

// 4. Noise features: recomputed with the same seeded noise, by hand.
{
    const data = m.makeData(3);
    for (const extra of m.NOISE_FEATURES) {
        const r = createRng(11 + extra);
        const ext = (pts) => pts.map(p => ({ ...p, z: Array.from({ length: extra }, () => r.normal(0, 0.6)) }));
        const tr = ext(data.train), va = ext(data.val);
        let right = 0;
        for (const q of va) {
            const ds = tr.map((p, i) => [p.z.reduce((s, z, j) => s + (z - q.z[j]) ** 2, (p.x - q.x) ** 2 + (p.y - q.y) ** 2), i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
            const tally = [0, 0];
            for (const [, i] of ds.slice(0, m.STUDY_K)) tally[tr[i].label]++;
            if ((tally[1] > tally[0] ? 1 : 0) === q.label) right++;
        }
        t.ok(Math.abs(right / va.length - m.noiseFeatureAccuracy(data, extra)) < 1e-12, `noise features ${extra}`);
    }
    const accs = m.NOISE_FEATURES.map(e => m.noiseFeatureAccuracy(data, e));
    t.ok(accs.every((a, i) => i === 0 || a < accs[i - 1]), 'seed 3: accuracy falls with each block of noise features');
    let falls = 0;
    for (const seed of SEEDS.slice(0, 20)) { const d = m.makeData(seed); if (m.noiseFeatureAccuracy(d, 80) < m.noiseFeatureAccuracy(d, 0) - 0.05) falls++; }
    t.ok(falls >= 18, `80 noise features cost > 5 points on ${falls}/20 seeds`);
    console.log(`noise features: seed 3 ${accs.map(pctOf).join(' → ')}; 80 extra costs > 5 points on ${falls}/20 seeds`);
}

// 5. Concentration: replayed independently; ratio rises with dimension.
{
    const ratios = m.DIMS.map(d => m.concentration(d));
    t.ok(ratios.every((r, i) => i === 0 || r > ratios[i - 1]), 'ratio rises with dimension');
    t.ok(ratios[0] < 0.1 && ratios[ratios.length - 1] > 0.85, 'ends of the ratio range');
    for (const d of [2, 10]) {
        const r = createRng(5 + d);
        const P = Array.from({ length: 200 }, () => Array.from({ length: d }, () => r.next()));
        const out = [];
        for (let q = 0; q < 30; q++) {
            const Q = Array.from({ length: d }, () => r.next());
            const ds = P.map(p => Math.hypot(...p.map((v, j) => v - Q[j])));
            out.push(Math.min(...ds) / Math.max(...ds));
        }
        t.ok(Math.abs(avg(out) - m.concentration(d)) < 1e-9, `concentration ${d}D`);
    }
    console.log('nearest ÷ farthest:', m.DIMS.map((d, i) => `${d}D ${ratios[i].toFixed(2)}`).join(', '));
}

// 6. The misconception study, independently recounted.
{
    const st = m.overfitStudy();
    const r = createRng(23);
    const one = [], best = [];
    let allPerfect = true;
    for (let i = 0; i < st.count; i++) {
        const data = m.makeData(r.int(1, 1e9));
        if (acc(data.train, data.train, 1) !== 1) allPerfect = false;
        const a = [1, 3, 5, 7, 9, 11, 15, 21].map(k => acc(data.train, data.val, k));
        one.push(a[0]); best.push(Math.max(...a));
    }
    t.ok(allPerfect && st.trainOne === 1, 'k = 1 perfect on training data every time');
    t.ok(Math.abs(avg(one) - st.one) < 1e-12 && Math.abs(avg(best) - st.best) < 1e-12, 'study means');
    t.ok(st.best - st.one > 0.03, 'best k clearly beats k = 1');
    console.log(`misconception: k = 1 train ${pctOf(st.trainOne)}, val ${pctOf(st.one)}; best k ${pctOf(st.best)} over ${st.count} datasets`);
}

const b = balance(allPrompts, {
    'copy the nearest point': (p) => strategyInput.find(x => x.p === p).nearest,
    'majority of all 7 ranks drawn': (p) => strategyInput.find(x => x.p === p).seven,
    'majority of ranks 1–3 whatever k': (p) => strategyInput.find(x => x.p === p).three,
    'majority of ranks 1–5 whatever k': (p) => strategyInput.find(x => x.p === p).five,
});
console.log(`queries where k = 3 and k = 5 disagree: ${kSensitive}/${strategyInput.length}`);
for (const key of ['nearest', 'seven', 'three', 'five']) {
    const rate = 100 * strategyInput.filter(x => x[key] === x.p.correct).length / strategyInput.length;
    t.ok(Math.abs(rate - 50) <= 10, `shortcut ${key} within ten points of chance (${rate.toFixed(1)}%)`);
}
console.log('prompts:', b.text);
console.log(`pickQueries over 300 seeds: nearest point agrees ${(100 * avg(nearestPick)).toFixed(1)}%, majority of 7 agrees ${(100 * avg(sevenMajority)).toFixed(1)}%`);
console.log(`units act: the star's neighbours survive the stretch on ${movedZero}/${SEEDS.length} seeds`);
t.ok(b.best <= 60 && b.bestLabel <= 60, 'prompt balance');
t.done();
