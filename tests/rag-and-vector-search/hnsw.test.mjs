// HNSW page: node hnsw.test.mjs <repo root>
// Ground truth is computed here without the page's helpers: exact neighbours
// by a full sort on our own distance, recall by set overlap, levels redrawn
// from the seeded generator with the formula, graph caps read off the links.
// The page's replay() must reproduce lib/ml/vectorIndex's searchHNSW exactly
// (results, distance counts and the order of expansions). Headline: mean
// recall@10 over the 28 MiniLM questions is at least 0.95 at the default ef.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { slicePage, harness, clean, rateReport, loadRag } from './_slice.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = process.argv[2] ?? process.cwd();
const H = harness('hnsw');
const { ok } = H;
const V = await import(pathToFileURL(path.join(root, 'lib/ml/vectorIndex.js')).href);
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);
const rel = 'app/rag-and-vector-search/hnsw/page.js';
const src = fs.readFileSync(path.join(root, rel), 'utf8');
const P = await slicePage(root, rel, {
    name: 'hnsw',
    imports: [
        ['{ bruteForce, buildHNSW, searchHNSW, recallAtK }', 'lib/ml/vectorIndex.js'],
        ['{ createRng }', 'lib/random.js'],
    ],
    icons: ['Compass', 'MousePointer2', 'Share2', 'Layers', 'ArrowDownToLine', 'Gauge', 'Database', 'ListChecks', 'RotateCcw', 'Unplug', 'Check', 'X'],
    exports: ['POINT_SEED', 'GRAPH_SEED', 'N2', 'M2', 'EFC2', 'K2', 'EF2', 'Q2', 'PROMPT_SLOTS', 'M_REAL', 'EFC_REAL', 'K_REAL', 'EF_DEFAULT', 'EF_GRID', 'SCALE_NS', 'ACTS',
        'POINTS2', 'HNSW2', 'COUNTS2', 'TOUR', 'FLAT_TOUR', 'EXACT2', 'makePoints', 'replay', 'walkedEdges', 'layerCounts',
        'prepare', 'measureScale', 'generateSteps', 'predictFor', 'formulaFor'],
});
const rag = await loadRag(root);

// ── exports ──
const exportLines = src.split('\n').filter(l => /^export /.test(l));
ok(exportLines.length === 1 && /^export default function HnswPage/.test(exportLines[0]), 'page.js exports only its default component');

// ── independent helpers ──
const d2 = (a, b) => { let s = 0; for (let j = 0; j < a.length; j++) s += (a[j] - b[j]) ** 2; return s; };
const exactTop = (pts, q, k) => pts.map((p, id) => ({ id, d: d2(p, q) })).sort((a, b) => a.d - b.d || a.id - b.id).slice(0, k);
const overlap = (a, b) => { const B = new Set(b); return a.filter(x => B.has(x)).length; };
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;

// ── the 2D points ──
const PTS = P.POINTS2;
ok(PTS.length === P.N2, `${PTS.length} points`);
ok(PTS.every(([x, y]) => x >= 0.3 && x <= 9.7 && y >= 0.3 && y <= 5.7 && near(x * 10, Math.round(x * 10)) && near(y * 10, Math.round(y * 10))), 'points inside the plane, one decimal');
let minSep = Infinity;
PTS.forEach((a, i) => PTS.forEach((b, j) => { if (j > i) minSep = Math.min(minSep, Math.sqrt(d2(a, b))); }));
ok(minSep >= 0.5 - 1e-9, `minimum separation ${minSep.toFixed(2)}`);
ok(JSON.stringify(P.makePoints(P.POINT_SEED, P.N2)) === JSON.stringify(PTS), 'points reproduce from the seed');
ok(JSON.stringify(V.buildHNSW(PTS, { M: P.M2, efConstruction: P.EFC2, seed: P.GRAPH_SEED })) === JSON.stringify(P.HNSW2), 'graph reproduces from its seed');

// ── levels: redrawn from the generator with the formula ──
function drawLevels(n, M, seed) {
    const rng = createRng(seed);
    return Array.from({ length: n }, () => Math.floor(-Math.log(1 - rng.next()) / Math.log(M)));
}
const lv2 = drawLevels(P.N2, P.M2, P.GRAPH_SEED);
ok(JSON.stringify(lv2) === JSON.stringify(P.HNSW2.levels), 'toy levels match the formula');
const counts2 = Array.from({ length: Math.max(...lv2) + 1 }, (_, l) => lv2.filter(v => v >= l).length);
ok(JSON.stringify(counts2) === JSON.stringify(P.COUNTS2), `toy layer counts ${counts2}`);
ok(JSON.stringify(counts2) === JSON.stringify([60, 14, 6, 3]), 'toy layer counts are the ones the text quotes');
ok(P.HNSW2.entry === lv2.indexOf(Math.max(...lv2)), `entry #${P.HNSW2.entry} is the first point drawn to the top layer`);
// P(level ≥ l) = M^-l over a large draw
for (const M of [3, 4, 6, 8]) {
    const big = drawLevels(200000, M, 99);
    for (let l = 0; l <= 3; l++) {
        const share = big.filter(v => v >= l).length / big.length;
        ok(Math.abs(share - M ** -l) < 0.006, `P(level ≥ ${l}) with M = ${M}: ${share.toFixed(4)} vs ${(M ** -l).toFixed(4)}`);
    }
}

// ── graph structure: caps and layer membership ──
function checkGraph(idx, M, label) {
    idx.neighbors.forEach((layers, id) => {
        ok(layers.length === idx.levels[id] + 1, () => `${label}: #${id} has a list per layer`);
        layers.forEach((list, l) => {
            ok(list.length <= (l === 0 ? 2 * M : M), () => `${label}: #${id} layer ${l} has ${list.length} links`);
            ok(new Set(list).size === list.length && !list.includes(id), () => `${label}: #${id} layer ${l} links distinct, no self-link`);
            ok(list.every(j => idx.levels[j] >= l), () => `${label}: #${id} layer ${l} links only to points on that layer`);
        });
    });
}
checkGraph(P.HNSW2, P.M2, 'toy');

// ── replay = searchHNSW: results, distance counts and the order of expansions ──
function sameAsLibrary(idx, pts, q, k, ef, flat, label) {
    const r = P.replay(idx, pts, q, k, ef, { flat });
    const lib = V.searchHNSW(flat ? { ...idx, maxLevel: 0 } : idx, pts, q, k, ef, { trace: true });
    ok(JSON.stringify(r.results.map(x => x.id)) === JSON.stringify(lib.results.map(x => x.id)), () => `${label}: results`);
    ok(r.results.every((x, i) => x.dist === lib.results[i].dist), () => `${label}: distances`);
    ok(r.comparisons === lib.comparisons, () => `${label}: ${r.comparisons} vs ${lib.comparisons} comparisons`);
    const order = r.layers.flatMap(L => L.events.map(e => `${L.layer}:${e.at.id}`));
    ok(JSON.stringify(order) === JSON.stringify(lib.steps.map(s => `${s.layer}:${s.at}`)), () => `${label}: expansion order`);
    // the replay's own bookkeeping: distances counted = distances listed; the stop rule holds
    const listed = r.layers.reduce((s, L) => s + L.events.reduce((t, e) => t + e.checked.filter(c => !c.seen).length, 0), 1);
    ok(listed === r.comparisons, () => `${label}: listed checks ${listed}`);
    r.layers.forEach(L => {
        ok(L.width === (L.layer === 0 ? Math.max(ef, k) : 1), () => `${label}: width on layer ${L.layer}`);
        if (L.stop.kind === 'farther') ok(L.stop.next.dist > L.stop.worst.dist, () => `${label}: stop rule on layer ${L.layer}`);
        L.events.forEach(e => e.checked.filter(c => !c.seen).forEach(c => ok(c.dist === d2(pts[c.id], q), () => `${label}: checked distance`)));
    });
    return r;
}
const rng = createRng(20261106);
const toyIdx = { 4: P.HNSW2 };
for (const M of [3, 5, 6, 8]) { toyIdx[M] = V.buildHNSW(PTS, { M, efConstruction: P.EFC2, seed: P.GRAPH_SEED }); checkGraph(toyIdx[M], M, `toy M=${M}`); }
let toyRecallSum = 0, toyRuns = 0;
for (let t = 0; t < 1500; t++) {
    const q = [Math.round(rng.next() * 100) / 10, Math.round(rng.next() * 60) / 10];
    const k = rng.int(1, 5), ef = rng.int(1, 12), M = [3, 4, 5, 6, 8][rng.int(0, 4)], flat = rng.next() < 0.3;
    const r = sameAsLibrary(toyIdx[M], PTS, q, k, ef, flat, `toy q=${q} k=${k} ef=${ef} M=${M}${flat ? ' flat' : ''}`);
    const truth = exactTop(PTS, q, k).map(x => x.id);
    const rec = overlap(r.results.map(x => x.id), truth) / k;
    ok(near(rec, V.recallAtK(r.results, truth.map(id => ({ id })))), 'recallAtK matches set overlap');
    toyRecallSum += rec; toyRuns++;
}
console.log(`   toy: mean recall over ${toyRuns} random searches ${(toyRecallSum / toyRuns).toFixed(3)}`);

// ── the tour ──
const T = P.TOUR;
sameAsLibrary(P.HNSW2, PTS, P.Q2, P.K2, P.EF2, false, 'tour');
const truth2 = exactTop(PTS, P.Q2, P.K2).map(x => x.id);
ok(JSON.stringify(T.results.map(r => r.id)) === JSON.stringify(truth2), `tour finds the exact top ${P.K2}: ${truth2}`);
ok(JSON.stringify(P.EXACT2.map(r => r.id)) === JSON.stringify(truth2), 'EXACT2 is the exact top 3');
ok(T.layers.length === P.HNSW2.maxLevel + 1 && T.layers.map(L => L.layer).join() === '3,2,1,0', 'tour visits layers 3, 2, 1, 0');
ok(T.layers[3].stop.kind === 'farther', 'layer 0 stops by the ef rule');
const F = P.FLAT_TOUR;
sameAsLibrary(P.HNSW2, PTS, P.Q2, 1, 1, true, 'flat tour');
const flatHops = F.layers[0].events.length - 1;
ok(F.results[0].id === truth2[0] && flatHops === 4 && F.comparisons === 25, `flat greedy walk: #${F.results[0].id}, ${flatHops} hops, ${F.comparisons} distances`);
// walked edges follow real links on their layer
T.layers.forEach(L => P.walkedEdges(L).forEach(([a, b]) => ok(P.HNSW2.neighbors[a][L.layer].includes(b), `walked edge #${a}→#${b} is a link on layer ${L.layer}`)));

// ── MiniLM ──
const t0 = Date.now();
const prep = P.prepare(rag);
console.log(`   prepare: ${Date.now() - t0} ms`);
const X = rag.docVectors;
checkGraph(prep.index, P.M_REAL, 'MiniLM');
const lvR = drawLevels(X.length, P.M_REAL, 1);
ok(JSON.stringify(lvR) === JSON.stringify(prep.index.levels), 'MiniLM levels match the formula');
ok(JSON.stringify(prep.counts) === JSON.stringify(Array.from({ length: Math.max(...lvR) + 1 }, (_, l) => lvR.filter(v => v >= l).length)), `MiniLM layer counts ${prep.counts}`);
const exactR = rag.queryVectors.map(q => exactTop(X, q, P.K_REAL).map(x => x.id));
ok(prep.exact.every((e, i) => JSON.stringify(e.map(x => x.id)) === JSON.stringify(exactR[i])), 'prepare.exact = our own exact top 10');
const ourCurve = P.EF_GRID.map(ef => {
    let rec = 0, cost = 0, nn = 0;
    rag.queryVectors.forEach((q, i) => {
        const r = sameAsLibrary(prep.index, X, q, P.K_REAL, ef, false, `MiniLM q${i} ef=${ef}`);
        rec += overlap(r.results.map(x => x.id), exactR[i]) / P.K_REAL;
        cost += r.comparisons;
        nn += r.results[0].id === exactR[i][0];
    });
    return { ef, recall: rec / 28, cost: cost / 28, nn };
});
ourCurve.forEach((c, i) => {
    const p = prep.curve[i];
    ok(p.ef === c.ef && near(p.recall, c.recall) && near(p.cost, c.cost) && p.nn === c.nn, `curve at ef ${c.ef}: ${c.recall.toFixed(3)} / ${c.cost.toFixed(1)} / ${c.nn}`);
});
const def = ourCurve.find(c => c.ef === P.EF_DEFAULT);
ok(def.recall >= 0.95, `HEADLINE: mean recall@10 at the default ef = ${P.EF_DEFAULT} is ${def.recall.toFixed(3)} (≥ 0.95)`);
ok(prep.def.ef === P.EF_DEFAULT && near(prep.def.recall, def.recall), 'prep.def is the default ef');
ok(def.cost < X.length, `default ef costs ${def.cost.toFixed(1)} distances, under brute force's ${X.length}`);
ok(ourCurve[ourCurve.length - 1].recall === 1 && ourCurve[0].recall < def.recall, 'recall rises from ef 10 to 1.0 at ef 64');
for (let i = 1; i < ourCurve.length; i++) ok(ourCurve[i].cost > ourCurve[i - 1].cost, `cost rises with ef (${ourCurve[i].ef})`);
// flat MiniLM searches agree with the library too
rag.queryVectors.forEach((q, i) => [1, 10, 20].forEach(ef => sameAsLibrary(prep.index, X, q, ef === 1 ? 1 : P.K_REAL, ef, true, `MiniLM flat q${i} ef=${ef}`)));
// greedy, with and without layers
let gL = 0, gF = 0;
rag.queryVectors.forEach((q, i) => {
    if (V.searchHNSW(prep.index, X, q, 1, 1).results[0].id === exactR[i][0]) gL++;
    if (V.searchHNSW({ ...prep.index, maxLevel: 0 }, X, q, 1, 1).results[0].id === exactR[i][0]) gF++;
});
ok(prep.greedy.layered === gL && prep.greedy.flat === gF, `greedy nearest found: ${gL}/28 layered, ${gF}/28 flat`);
ok(gL === 17 && gF === 7 && def.nn === 27, 'the misconception card fallbacks (17, 7, 27) match');
// share of distances on layer 0, from the replay
let l0 = 0, all = 0;
rag.queryVectors.forEach(q => { const r = P.replay(prep.index, X, q, P.K_REAL, P.EF_DEFAULT); l0 += r.layers.find(L => L.layer === 0).computed; all += r.comparisons; });
ok(near(prep.layer0Share, l0 / all), `layer-0 share ${(l0 / all).toFixed(3)}`);
ok(near(def.cost, 97.6, 0.05) && def.recall.toFixed(3) === '0.957', 'the misconception card fallbacks (0.957, 97.6) match');

// ── scaling ──
const t1 = Date.now();
const scale = P.measureScale();
console.log(`   scale: ${Date.now() - t1} ms; ${scale.map(r => `${r.n}: ${r.layered.toFixed(1)} / ${r.flat.toFixed(1)}`).join(', ')}`);
ok(scale.map(r => r.n).join() === P.SCALE_NS.join(), 'scale sizes');
scale.forEach((r, i) => {
    ok(r.recallL === 1 && r.recallF >= 0.999, `scale ${r.n}: recall ${r.recallL} layered, ${r.recallF} flat`);
    ok(Number.isInteger(Math.round(r.recallF * 2000)) && Math.abs(r.recallF * 2000 - Math.round(r.recallF * 2000)) < 1e-9, `scale ${r.n}: flat recall is a whole number of hits`);
    ok(r.layered < r.n && r.flat < r.n, `scale ${r.n}: both under brute force`);
    if (i > 0) {
        const step = r.layered - scale[i - 1].layered;
        ok(step >= 5 && step <= 15, `scale ${r.n}: layered adds ${step.toFixed(1)} (about ten)`);
        ok(r.flat > scale[i - 1].flat, `scale ${r.n}: flat grows`);
    }
});
ok(scale[2].flat > 2 * scale[2].layered && scale[3].flat > 2 * scale[3].layered, 'flat costs over twice the layered graph at 1,600 and 6,400');

// ── steps ──
const steps = P.generateSteps(rag, prep);
ok(steps.length === 20, `${steps.length} steps`);
ok(steps.every(s => clean(s.explanation) && s.explanation === s.explanation.trim()), 'explanations clean');
ok(steps.every((s, i) => i === 0 || s.act >= steps[i - 1].act) && new Set(steps.map(s => s.act)).size === 6, 'acts in order, all six present');
steps.forEach((s, i) => ok(clean(P.formulaFor(s, prep)), `formula ${i} clean`));
const fmt = (x) => Math.sqrt(x).toFixed(2);
// every distance quoted in the tour's text is a real distance from q
steps.filter(s => s.kind === 'walk' || s.kind === 'beam').forEach(s => {
    for (const m of s.explanation.matchAll(/#(\d+) \((\d+\.\d\d)\)/g)) ok(fmt(d2(PTS[+m[1]], P.Q2)) === m[2], `quoted d(#${m[1]}) = ${m[2]}`);
    for (const m of s.explanation.matchAll(/#(\d+) at (\d+\.\d\d)/g)) ok(fmt(d2(PTS[+m[1]], P.Q2)) === m[2], `quoted d(#${m[1]}) = ${m[2]}`);
});
// walk formulas: the substituted square root is the distance
steps.filter(s => s.kind === 'walk').forEach(s => {
    const f = P.formulaFor(s, prep);
    const p = PTS[s.at];
    ok(f.includes(`(${P.Q2[0]} - ${p[0]})^2 + (${P.Q2[1]} - ${p[1]})^2} = ${fmt(d2(p, P.Q2))}`), `walk formula at #${s.at}`);
});
// act 2 numbers
ok(steps[2].explanation.includes('60, 15, 3.75, 0.94') && steps[2].explanation.includes('60, 14, 6, 3'), 'expected and drawn counts quoted');
ok(steps[3].explanation.includes('#9, #35 and #51') && P.HNSW2.levels.map((l, id) => l === 3 ? id : -1).filter(x => x >= 0).join() === '9,35,51', 'top layer holds #9, #35, #51');
ok(steps[1].explanation.includes('4 hops and 25 distances'), 'flat walk numbers quoted');
// act 5 numbers
const c10 = ourCurve[0], c64 = ourCurve[ourCurve.length - 1];
const real = steps.filter(s => s.kind === 'real');
ok(real[0].explanation.includes(`${c10.recall.toFixed(3)} for ${c10.cost.toFixed(1)}`) && real[0].explanation.includes(`${def.recall.toFixed(3)} for ${def.cost.toFixed(1)}`)
    && real[0].explanation.includes(`${c64.recall.toFixed(3)} for ${c64.cost.toFixed(1)}`), 'ef curve quoted');
ok(real[1].explanation.includes(`only ${gL} of the 28`) && real[1].explanation.includes(`${gF} of 28`) && real[1].explanation.includes(`${Math.round(100 * l0 / all)}%`), 'greedy numbers quoted');
const doneStep = steps.find(s => s.kind === 'beam' && s.done);
ok(doneStep.explanation.includes(`after ${T.comparisons} distances, against 60`) && doneStep.explanation.includes('exactly the true 3 nearest'), 'done step numbers');

// ── prompts ──
const prompts = [];
steps.forEach((s, i) => {
    const p = P.predictFor(s, steps[i + 1]);
    if (!s.ask) { ok(p === null, `step ${i}: no prompt`); return; }
    ok(p !== null, `step ${i}: prompt`);
    if (!p) return;
    prompts.push({ ...p, step: s, i });
    const L = T.layers[s.layerIdx];
    const ev = L.events[s.upTo];
    const fresh = ev.checked.filter(c => !c.seen);
    // ground truth: the unchecked link closest to q, from our own distances
    const truth = [...s.unchecked].sort((a, b) => d2(PTS[a], P.Q2) - d2(PTS[b], P.Q2) || a - b)[0];
    ok(p.options[p.correct] === `#${truth}`, `step ${i}: answer #${truth}`);
    ok(new Set(p.options).size === p.options.length && p.options.length === s.unchecked.length, `step ${i}: distinct options, one per link`);
    ok(JSON.stringify([...s.unchecked].sort((a, b) => a - b)) === JSON.stringify(fresh.map(c => c.id).sort((a, b) => a - b)), `step ${i}: unchecked = the links the search computes next`);
    ok(p.correct === s.slot, `step ${i}: answer at the planned slot ${s.slot}`);
    ok([p.question, p.because, ...p.options].every(clean), `step ${i}: prompt clean`);
    // visible by eye: the closest beats the next by a margin
    const ds = s.unchecked.map(id => Math.sqrt(d2(PTS[id], P.Q2))).sort((a, b) => a - b);
    ok(ds[1] - ds[0] >= 0.4, `step ${i}: margin ${(ds[1] - ds[0]).toFixed(2)}`);
    // no distance of an option is on screen: the last-check table only shows the same layer, where these are unvisited
    ok(!s.prevEvent || s.prevEvent.checked.every(c => !s.unchecked.includes(c.id)), `step ${i}: last-check table shows no option's distance`);
    ok(!s.prevEvent || s.prevLayer === L.layer, `step ${i}: last-check table is from this layer`);
    // the next step tells the outcome
    const next = steps[i + 1];
    ok(next.explanation.includes(`#${truth} (${fmt(d2(PTS[truth], P.Q2))})`), `step ${i}: next step quotes the answer's distance`);
    const moves = d2(PTS[truth], P.Q2) < ev.at.dist;
    ok(moves ? next.explanation.includes(`moves to #${truth}`) : next.explanation.includes(`so layer ${L.layer} is done`), `step ${i}: next step tells the move`);
    ok(moves === p.because.includes('moves there'), `step ${i}: because agrees`);
});
ok(prompts.length === 5 && prompts.map(p => p.options.length).join() === '2,4,4,2,2', `prompt sizes ${prompts.map(p => p.options.length)}`);
const rep = rateReport('hnsw prompts', prompts, {
    'lowest id': (p) => p.options.indexOf(`#${Math.min(...p.step.unchecked)}`),
    'highest id': (p) => p.options.indexOf(`#${Math.max(...p.step.unchecked)}`),
    'listed first in the question': (p) => p.options.indexOf(`#${[...p.step.unchecked].sort((a, b) => a - b)[0]}`),
    'link nearest the current point': (p) => p.options.indexOf(`#${[...p.step.unchecked].sort((a, b) => d2(PTS[a], PTS[p.step.at]) - d2(PTS[b], PTS[p.step.at]))[0]}`),
    'link farthest from the current point': (p) => p.options.indexOf(`#${[...p.step.unchecked].sort((a, b) => d2(PTS[b], PTS[p.step.at]) - d2(PTS[a], PTS[p.step.at]))[0]}`),
});
ok(rep.best - rep.chance <= 0.1 + 1e-9, `best fixed button within ten points of chance`);
const idStrategies = [(p) => Math.min(...p.step.unchecked), (p) => Math.max(...p.step.unchecked)];
idStrategies.forEach((f, j) => {
    const hits = prompts.filter(p => p.options[p.correct] === `#${f(p)}`).length / prompts.length;
    ok(hits - rep.chance <= 0.2 + 1e-9, `id strategy ${j}: ${(100 * hits).toFixed(0)}%`);
});

// ── quiz ──
const quizSrc = src.slice(src.indexOf('const quizQuestions'), src.indexOf('const codeExample'));
const quiz = new Function(quizSrc.replace('const quizQuestions =', 'return'))();
ok(quiz.length === 3, '3 questions');
quiz.forEach((qq, i) => {
    ok(qq.options.length === 4 && new Set(qq.options).size === 4 && qq.correct >= 0 && qq.correct < 4, `quiz ${i} shape`);
    ok(![qq.question, qq.explanation, ...qq.options].some(t => /\\[a-z]+|undefined|NaN/.test(t)), `quiz ${i} plain Unicode`);
});
ok(quiz[1].options[quiz[1].correct] === '1/16' && near(4 ** -2, 1 / 16), 'quiz 2: P(level ≥ 2) with M = 4 is 1/16');
ok(new Set(quiz.map(q => q.correct)).size === 3, 'quiz answers at different positions');

// ── the NumPy snippet ──
const start = src.indexOf('const codeExample = `') + 'const codeExample = `'.length;
const code = src.slice(start, src.indexOf('`;', start));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsaverse-test-'));
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'snippet.py'), code + '\n');
const out = execFileSync('python', ['-I', 'snippet.py'], { cwd: dir, encoding: 'utf8', env: { ...process.env, PYTHONUTF8: '1' } }).trim().split(/\r?\n/).map(s => s.trim());
console.log(`   snippet printed: ${out.join(' | ')}`);
ok(JSON.stringify(out) === JSON.stringify(['[1.0, 0.2492, 0.0623, 0.0159]', '8 123', '16 198']), 'snippet output matches its comments');
ok(code.includes('# [1.0, 0.2492, 0.0623, 0.0159]') && code.includes('# 8 123') && code.includes('# 16 198'), 'comments quote those values');

H.done(`${prompts.length} prompts`);
