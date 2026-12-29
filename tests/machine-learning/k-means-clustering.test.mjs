// k-Means Clustering — property suite.
// Ground truth: every recorded half-step against an independent assign
// (argmin over squared distances) and update (column means), J recomputed
// from scratch and checked never to rise; convergence; Voronoi cells
// against area and nearest-centre membership on random samples; the tour's
// prompts against independent nearest centres and the next real step; the
// studies recounted with the engine called directly; every quoted number
// recomputed.
import { loadPage, counter, clean, balance } from './_slice.mjs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const root = process.argv[2];
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);
const { kmeans } = await import(pathToFileURL(path.join(root, 'lib/ml/vectorIndex.js')).href);
const m = await loadPage(root, 'app/machine-learning/k-means-clustering/page.js', {
    libs: { 'lib/random.js': ['createRng', 'randomSeed'], 'lib/ml/datasets.js': ['makeDataset'], 'lib/ml/vectorIndex.js': ['kmeans', 'objective', 'squaredL2'] },
    exports: ['generateSteps', 'predictFor', 'formulaFor', 'run', 'bestJ', 'trapStudy', 'restartStudy', 'nineBlobs', 'makeData', 'nearest', 'tourStarts',
        'voronoiCell', 'polygonArea', 'N_POINTS', 'K_TOUR', 'TIE_RATIO', 'TRAP_RATIO', 'RANGE', 'LETTERS', 'NINE', 'MAX_ITERS', 'K_RANGE', 'RESTARTS', 'STUDY_STARTS'],
});
const t = counter('k-means-clustering');
const fx = (v, d = 2) => { const r = Number(v.toFixed(d)); return (Object.is(r, -0) ? 0 : r).toFixed(d).replace('-', '−'); };

// Independent pieces.
const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
const argmin = (v, C) => { let b = 0; for (let j = 1; j < C.length; j++) if (d2(v, C[j]) < d2(v, C[b])) b = j; return b; };
const isTie = (v, C) => { const ds = C.map(c => d2(v, c)).sort((a, b) => a - b); return ds.length > 1 && ds[1] - ds[0] < 1e-12; };
const Jof = (V, C, A) => V.reduce((s, v, i) => s + d2(v, C[A[i]]), 0);
const means = (V, A, k, old) => Array.from({ length: k }, (_, j) => {
    const mem = V.filter((_, i) => A[i] === j);
    return mem.length ? [mem.reduce((s, p) => s + p[0], 0) / mem.length, mem.reduce((s, p) => s + p[1], 0) / mem.length] : old[j];
});
const close = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b));
const engineJ = (V, k, seed, init) => { const r = kmeans(V, k, { seed, iters: m.MAX_ITERS, init }); return r.history[r.history.length - 1].objective; };

/* 1. Every half-step of many runs. */
function checkRun(V, k, seed, init, label) {
    const r = m.run(V, k, seed, init);
    t.ok(r.halves.length === 2 * r.iters, `${label}: two halves per iteration`);
    let prevJ = Infinity, prevA = null, C = r.start;
    const startEngine = kmeans(V, k, { seed, iters: 0, init }).centroids;
    t.ok(r.start.every((c, j) => c[0] === startEngine[j][0] && c[1] === startEngine[j][1]), `${label}: start centres`);
    if (init === 'random') t.ok(r.start.every(c => V.some(v => v[0] === c[0] && v[1] === c[1])), `${label}: random start sits on data points`);
    for (let h = 0; h < r.halves.length; h += 2) {
        const a = r.halves[h], u = r.halves[h + 1];
        t.ok(a.kind === 'assign' && u.kind === 'update' && a.it === h / 2 + 1 && u.it === a.it, `${label}: half order`);
        t.ok(a.centroids === C || a.centroids.every((c, j) => c[0] === C[j][0] && c[1] === C[j][1]), `${label}: assign uses the current centres`);
        V.forEach((v, i) => { if (!isTie(v, C)) t.ok(a.assign[i] === argmin(v, C), () => `${label} it ${a.it}: point ${i} goes to its nearest centre`); });
        t.ok(close(a.J, Jof(V, C, a.assign)), `${label}: J after assign recomputed`);
        t.ok(a.J <= prevJ + 1e-9, () => `${label} it ${a.it}: assign never raises J (${prevJ} → ${a.J})`);
        const want = means(V, a.assign, k, C);
        t.ok(u.centroids.every((c, j) => close(c[0], want[j][0]) && close(c[1], want[j][1])), `${label}: update moves each centre to its mean`);
        t.ok(u.from === C || u.from.every((c, j) => c[0] === C[j][0]), `${label}: update records where it came from`);
        t.ok(close(u.J, Jof(V, u.centroids, a.assign)), `${label}: J after update recomputed`);
        t.ok(u.J <= a.J + 1e-9, () => `${label} it ${a.it}: update never raises J (${a.J} → ${u.J})`);
        prevJ = u.J; prevA = a.assign; C = u.centroids;
        if (h + 2 === r.halves.length && r.iters < m.MAX_ITERS) {
            const before = h ? r.halves[h - 2].assign : null;
            t.ok(before && before.every((x, i) => x === a.assign[i]), `${label}: stops when nothing changes`);
            t.ok(close(u.J, a.J), `${label}: a converged update leaves J alone`);
        }
    }
    t.ok(r.J === prevJ && prevA.every((x, i) => x === r.final.assign[i]), `${label}: final state`);
    return r;
}
let runs = 0;
for (let ds = 1; ds <= 40; ds++) {
    for (const kind of ['blobs', 'moons', 'nine']) {
        const V = m.makeData(ds, kind);
        for (const k of [1, 2, 3, 5, 9]) for (const init of ['random', 'kmeans++']) for (const s of [1, 2]) { checkRun(V, k, ds * 10 + s, init, `${kind} ds${ds} k${k} ${init} s${s}`); runs++; }
    }
}

/* 2. Voronoi cells: they tile the box and each holds exactly the points nearest its centre. */
{
    const rng = createRng(4242);
    const [lo, hi] = m.RANGE;
    const boxArea = (hi - lo) ** 2;
    const inside = (poly, p) => {
        if (poly.length < 3) return false;
        let sign = 0;
        for (let i = 0; i < poly.length; i++) {
            const a = poly[i], b = poly[(i + 1) % poly.length];
            const cr = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
            if (Math.abs(cr) < 1e-12) continue;
            if (sign === 0) sign = Math.sign(cr); else if (Math.sign(cr) !== sign) return false;
        }
        return true;
    };
    for (let trial = 0; trial < 400; trial++) {
        const k = 1 + (trial % 9);
        const C = Array.from({ length: k }, () => [lo + (hi - lo) * rng.next(), lo + (hi - lo) * rng.next()]);
        if (trial % 50 === 7 && k > 1) C[k - 1] = [...C[0]];   // a duplicated centre
        const cells = C.map((_, j) => m.voronoiCell(C, j));
        t.ok(close(cells.reduce((s, c) => s + (c.length > 2 ? m.polygonArea(c) : 0), 0), boxArea, 1e-9), `trial ${trial}: cells tile the box`);
        for (let q = 0; q < 40; q++) {
            const p = [lo + (hi - lo) * rng.next(), lo + (hi - lo) * rng.next()];
            if (isTie(p, C)) continue;
            const own = argmin(p, C);
            const ds = C.map(c => d2(p, c)).sort((a, b) => a - b);
            if (ds.length > 1 && ds[1] - ds[0] < 1e-6) continue;   // too close to an edge to call
            t.ok(inside(cells[own], p), `trial ${trial}: sample lies in its nearest centre's cell`);
        }
    }
}

/* 3. The tour, over many seeds. */
const letterPrompts = [], switchPrompts = [];
let trappedMissing = 0, elbowRatios = [];
const SEEDS = 300;
for (let seed = 1; seed <= SEEDS; seed++) {
    const steps = m.generateSteps(seed);
    const V = m.makeData(seed);
    const best = Math.min(...Array.from({ length: 40 }, (_, s) => engineJ(V, 3, 97 + s, 'kmeans++')));
    const starts = m.tourStarts(V, seed);
    t.ok(close(starts.best, best), `seed ${seed}: best J`);
    const tour = m.run(V, 3, starts.good, 'random');
    if (starts.good !== seed) t.ok(tour.iters >= 4 && tour.J < 1.001 * best, `seed ${seed}: tour start converges to the best after ≥ 4 iterations`);
    if (starts.trapped === null) trappedMissing++;
    else t.ok(engineJ(V, 3, starts.trapped, 'random') > 1.5 * best, `seed ${seed}: trapped start is trapped`);

    steps.forEach((s, i) => {
        t.ok(clean(s.explanation) && s.explanation.length > 20, () => `seed ${seed} step ${i}: clean explanation`);
        const tex = m.formulaFor(s);
        t.ok(clean(tex) && !/(^|[^\\a-z])q?quad/.test(tex) && !/(^|[^\\]);/.test(tex), () => `seed ${seed} step ${i}: formula escapes (${tex.slice(0, 80)})`);
        if (s.J !== undefined && s.half) t.ok(s.explanation.includes(`J = ${fx(s.J, 3)}`) || s.explanation.includes(`→ ${fx(s.J, 3)}`), `seed ${seed} step ${i}: J quoted`);
        if (s.half === 'update') {
            t.ok(s.counts.reduce((a, b) => a + b, 0) === m.N_POINTS && s.explanation.includes(`its ${s.counts.join(', ')} points`), `seed ${seed}: update counts`);
        }
        if (s.half === 'assign' && i > 0) {
            const prevAssignStep = [...steps.slice(0, i)].reverse().find(p => p.half === 'assign');
            if (prevAssignStep) {
                const changed = s.assign.filter((c, n) => c !== prevAssignStep.assign[n]).length;
                if (changed === 0) t.ok(s.explanation.includes('not a single point changes'), 'convergence step');
                else t.ok(s.explanation.includes(`${changed} point${changed === 1 ? '' : 's'} switch`), () => `seed ${seed}: changed count ${changed}`);
            }
        }
        if (s.askJoin) {
            t.ok(s.noCells === true, 'picture step hides the cells');
            const next = steps[i + 1];
            const p = m.predictFor(s, next);
            t.ok(p !== null, 'prompt exists on the picture step');
            const v = V[s.highlight];
            const near = argmin(v, s.centroids);
            const ds = s.centroids.map(c => Math.sqrt(d2(v, c))).sort((a, b) => a - b);
            t.ok(ds[1] / ds[0] > m.TIE_RATIO, `seed ${seed}: the asked point is not a near-tie`);
            t.ok(next.joined === near && next.assign[s.highlight] === near && next.highlight === s.highlight, `seed ${seed}: the next real step agrees with the nearest centre`);
            t.ok(new Set(p.options).size === p.options.length && p.options.every(clean) && clean(p.question) && clean(p.because), 'prompt strings');
            t.ok(!/so it joins|\b(from [A-C],? ){2}/.test(s.explanation), 'picture-step text does not give the answer');
            if (s.assign) {
                const own = s.assign[s.highlight];
                t.ok(p.correct === (near !== own ? 0 : 1), `seed ${seed}: switch answer`);
                const upd = [...steps.slice(0, i)].reverse().find(q => q.half === 'update');
                switchPrompts.push({ ...p, s, V, own, near, movedAway: d2(v, s.centroids[own]) > d2(v, upd.from[own]) });
            } else {
                t.ok(p.correct === near && p.options.length === 3, `seed ${seed}: letter answer`);
                letterPrompts.push({ ...p, s, V, near });
            }
        } else if (i + 1 < steps.length) t.ok(m.predictFor(s, steps[i + 1]) === null, 'no prompt off the picture steps');
        if (s.trap === true && s.assign) {
            t.ok(close(s.J, Jof(V, s.centroids, s.assign)) && s.J > 1.5 * best, `seed ${seed}: trapped J`);
            t.ok(s.explanation.includes(`${fx(s.J / best, 1)} times the best J found (${fx(best, 3)})`), 'trapped ratio quoted');
            const study = m.trapStudy(V);
            let recount = 0;
            for (let st = 1; st <= m.STUDY_STARTS; st++) if (engineJ(V, 3, st, 'random') > m.TRAP_RATIO * best) recount++;
            t.ok(study.random === recount && s.explanation.includes(`${recount} of ${m.STUDY_STARTS} random starts end trapped`), `seed ${seed}: trap rate recounted`);
            t.ok(recount / m.STUDY_STARTS < 0.25, () => `seed ${seed}: "rare" on three blobs (${recount} of ${m.STUDY_STARTS})`);
        }
        if (s.elbow) {
            const want = m.K_RANGE.map(k => Math.min(...Array.from({ length: m.RESTARTS }, (_, r) => engineJ(V, k, 900 + r, 'kmeans++'))));
            t.ok(s.elbow.every((e, j) => close(e.J, want[j])), 'elbow values');
            t.ok(want.every((j, n) => n === 0 || j <= want[n - 1] + 1e-9), () => `seed ${seed}: elbow never rises (${want.map(x => x.toFixed(2))})`);
            elbowRatios.push((want[1] - want[2]) / (want[2] - want[3]));
        }
    });
    const reveal = steps.find(s => s.joined !== undefined);
    t.ok(!!reveal, `seed ${seed}: at least one prompt`);
}

/* 4. Prompt balance. */
const L = balance(letterPrompts, {
    'nearest by x only': (p) => argmin([p.V[p.s.highlight][0], 0], p.s.centroids.map(c => [c[0], 0])),
    'nearest by y only': (p) => argmin([0, p.V[p.s.highlight][1]], p.s.centroids.map(c => [0, c[1]])),
    'centre with most points nearby': (p) => { const owners = m.nearest(p.V, p.s.centroids); const n = [0, 1, 2].map(j => owners.filter(o => o === j).length); return n.indexOf(Math.max(...n)); },
});
console.log('letter prompts:', L.text);
for (const [name, rate] of L.text.split('; ').slice(1).map(s => s.split(/ (?=[\d.]+%$)/))) if (rate) t.ok(parseFloat(rate) - L.chance <= 25, `${name} (${rate}) — a partial rule, reported`);
t.ok(L.best - L.chance <= 10 && L.bestLabel - L.chance <= 10, 'letter prompts: fixed-button balance');
const S = balance(switchPrompts, {
    'switch iff nearest by x differs': (p) => (argmin([p.V[p.s.highlight][0], 0], p.s.centroids.map(c => [c[0], 0])) !== p.own ? 0 : 1),
    'switch iff nearest by y differs': (p) => (argmin([0, p.V[p.s.highlight][1]], p.s.centroids.map(c => [0, c[1]])) !== p.own ? 0 : 1),
    'switch iff own centre moved away': (p) => (p.movedAway ? 0 : 1),
});
console.log('switch prompts:', S.text);
t.ok(S.best - S.chance <= 10 && S.bestLabel - 50 <= 10, 'switch prompts: fixed-button balance');
for (const [name, rate] of S.text.split('; ').slice(1).map(s => s.split(/ (?=[\d.]+%$)/))) if (rate && !name.includes('moved away')) t.ok(Math.abs(parseFloat(rate) - 50) <= 25, `${name} (${rate})`);

/* 5. The misconception study on nine blobs, recounted. */
{
    const V9 = m.nineBlobs(6);
    t.ok(V9.length === m.NINE.per * 9, 'nine blobs size');
    const best = Math.min(...Array.from({ length: 40 }, (_, s) => engineJ(V9, 9, 97 + s, 'kmeans++')));
    const st = m.trapStudy(V9, 9);
    const cnt = (init) => { let n = 0; for (let s = 1; s <= m.STUDY_STARTS; s++) if (engineJ(V9, 9, s, init) > m.TRAP_RATIO * best) n++; return n; };
    t.ok(close(st.best, best) && st.random === cnt('random') && st.plusplus === cnt('kmeans++'), 'nine-blob study recounted');
    const rs = m.restartStudy(V9, 9);
    let rTrapped = 0;
    for (let g = 0; g < rs.groups; g++) { let low = Infinity; for (let r = 0; r < rs.per; r++) low = Math.min(low, engineJ(V9, 9, 5000 + g * rs.per + r, 'kmeans++')); if (low > m.TRAP_RATIO * best) rTrapped++; }
    t.ok(rs.trapped === rTrapped, 'restart study recounted');
    t.ok(st.random > st.plusplus && st.plusplus > rs.trapped, 'random > k-means++ > restarts');
    console.log(`nine blobs: best ${best.toFixed(3)}; random ${st.random}/200, k-means++ ${st.plusplus}/200, best of ${rs.per}: ${rs.trapped}/${rs.groups}`);
    // Over more nine-blob datasets, so the card's numbers are not one lucky draw.
    let r9 = 0, p9 = 0, n9 = 0;
    for (let ds = 1; ds <= 30; ds++) {
        const W = m.nineBlobs(ds);
        const b = Math.min(...Array.from({ length: 30 }, (_, s) => engineJ(W, 9, 97 + s, 'kmeans++')));
        for (let s = 1; s <= 30; s++) { n9++; if (engineJ(W, 9, s, 'random') > m.TRAP_RATIO * b) r9++; if (engineJ(W, 9, s, 'kmeans++') > m.TRAP_RATIO * b) p9++; }
    }
    console.log(`nine blobs over 30 datasets × 30 starts: random ${(100 * r9 / n9).toFixed(1)}%, k-means++ ${(100 * p9 / n9).toFixed(1)}%`);
    t.ok(r9 / n9 > 0.6 && p9 / n9 > 0.2 && p9 < r9, 'the card generalises across nine-blob datasets');
}

elbowRatios.sort((a, b) => a - b);
console.log(`elbow: drop 2→3 over drop 3→4 — min ${elbowRatios[0].toFixed(2)}, median ${elbowRatios[elbowRatios.length >> 1].toFixed(2)}`);
t.ok(elbowRatios[0] > 2, 'the elbow at k = 3 holds on every seed');
console.log(`${runs} runs checked half-step by half-step; ${trappedMissing} of ${SEEDS} seeds had no trapped start (act 5 shows only the fixes)`);
t.done(`${letterPrompts.length} letter + ${switchPrompts.length} switch prompts`);
