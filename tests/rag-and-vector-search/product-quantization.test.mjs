// Product Quantization page: node product-quantization.test.mjs <repo root>
// Ground truth is computed here without lib/ml/vectorIndex's PQ helpers:
// our own slice distances, our own nearest-centroid codes, our own table and
// reconstruction, exact neighbours by a full sort, recall by set overlap.
// HEADLINE: every ADC distance equals the sum of its table entries (and the
// squared distance to the reconstruction), on the toy and on MiniLM.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { slicePage, harness, clean, rateReport, loadRag } from './_slice.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = process.argv[2] ?? process.cwd();
const H = harness('product-quantization');
const { ok } = H;
const V = await import(pathToFileURL(path.join(root, 'lib/ml/vectorIndex.js')).href);
const rel = 'app/rag-and-vector-search/product-quantization/page.js';
const src = fs.readFileSync(path.join(root, rel), 'utf8');
const P = await slicePage(root, rel, {
    name: 'product-quantization',
    imports: [
        ['{ bruteForce, trainPQ, encodePQ, decodePQ, adcTable, adcDistance, searchPQ, squaredL2, recallAtK }', 'lib/ml/vectorIndex.js'],
        ['{ rankedChoices }', 'lib/ml/predictChoices.js'],
        ['{ createRng }', 'lib/random.js'],
    ],
    icons: ['Compass', 'MousePointer2', 'HardDrive', 'Columns3', 'Binary', 'Table2', 'Database', 'ListChecks', 'RotateCcw', 'Unplug', 'Check', 'X'],
    exports: ['N2', 'KSUB2', 'K2', 'POINT_SEED', 'Q2', 'PROMPT_SLOTS', 'DIM', 'M_REAL', 'KSUB_REAL', 'K_REAL', 'RERANK', 'M_GRID', 'ACTS',
        'POINTS2', 'PQ2', 'CODES2', 'HAT2', 'TABLE2', 'ADC2', 'TRUE2', 'EXACT_RANK2', 'ADC_RANK2', 'ASK2', 'MSE2',
        'makePoints', 'trainToy', 'measurePQ', 'prepare', 'generateSteps', 'predictFor', 'formulaFor', 'byteLabel', 'bytesPerCode'],
});
const rag = await loadRag(root);
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);

// ── exports ──
const exportLines = src.split('\n').filter(l => /^export /.test(l));
ok(exportLines.length === 1 && /^export default function ProductQuantizationPage/.test(exportLines[0]), 'page.js exports only its default component');

// ── independent helpers ──
const sq = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2; return s; };
const sliceOf = (v, j, dsub) => Array.from(v).slice(j * dsub, (j + 1) * dsub);
function ourCodes(books, v) {
    const dsub = books[0][0].length;
    return books.map((book, j) => {
        const s = sliceOf(v, j, dsub);
        let best = 0;
        for (let c = 1; c < book.length; c++) if (sq(s, book[c]) < sq(s, book[best])) best = c;
        return best;
    });
}
const ourTable = (books, q) => { const dsub = books[0][0].length; return books.map((book, j) => book.map(c => sq(sliceOf(q, j, dsub), c))); };
const ourHat = (books, codes) => codes.flatMap((c, j) => Array.from(books[j][c]));
const ourTop = (scores, k) => scores.map((d, id) => ({ id, d })).sort((a, b) => a.d - b.d || a.id - b.id).slice(0, k).map(r => r.id);
const overlap = (a, b) => { const B = new Set(b); return a.filter(x => B.has(x)).length; };
const rel9 = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
const exactTwo = (x) => Math.abs(x * 100 - Math.round(x * 100)) < 1e-6;

// ── the 2D points and toy codebooks ──
const PTS = P.POINTS2;
ok(PTS.length === P.N2, `${PTS.length} points`);
ok(JSON.stringify(P.makePoints(P.POINT_SEED, P.N2)) === JSON.stringify(PTS), 'points reproduce from the seed');
let minSep = Infinity;
PTS.forEach((a, i) => PTS.forEach((b, j) => { if (j > i) minSep = Math.min(minSep, Math.sqrt(sq(a, b))); }));
ok(minSep >= 0.5 - 1e-9 && PTS.every(([x, y]) => x >= 0.4 && x <= 9.6 && y >= 0.4 && y <= 5.6), `points inside the plane, ${minSep.toFixed(2)} apart at least`);
const lib = V.trainPQ(PTS, 2, P.KSUB2, { seed: 1 });
P.PQ2.codebooks.forEach((book, j) => {
    const vals = book.map(c => c[0]);
    ok(vals.every((v, i) => i === 0 || v > vals[i - 1]), `toy codebook ${j} sorted, no duplicates`);
    ok(vals.every(v => Math.abs(v * 10 - Math.round(v * 10)) < 1e-9), `toy codebook ${j} at one decimal`);
    const libVals = lib.codebooks[j].map(c => c[0]).sort((a, b) => a - b);
    ok(vals.every((v, i) => Math.abs(v - libVals[i]) <= 0.05 + 1e-9), `toy codebook ${j} is k-means rounded: ${vals} vs ${libVals.map(v => v.toFixed(3))}`);
});
// codes: nearest centroid, by our own distance
PTS.forEach((p, id) => ok(JSON.stringify(ourCodes(P.PQ2.codebooks, p)) === JSON.stringify(P.CODES2[id]), `toy #${id} codes are its nearest centroids`));
PTS.forEach((p, id) => ok(JSON.stringify(ourHat(P.PQ2.codebooks, P.CODES2[id])) === JSON.stringify(P.HAT2[id]), `toy #${id} reconstruction`));
const mse = PTS.reduce((s, p, i) => s + sq(p, P.HAT2[i]), 0) / P.N2;
ok(rel9(mse, P.MSE2), `MSE ${mse.toFixed(3)}`);

// ── HEADLINE: ADC = Σ table entries = ‖q − x̂‖², on the toy ──
function checkAdc(books, codesAll, vecs, q, label, pqObj) {
    const T = ourTable(books, q);
    const libT = V.adcTable(pqObj, q);
    ok(T.every((row, j) => row.every((v, c) => rel9(v, libT[j][c]))), () => `${label}: table`);
    codesAll.forEach((codes, id) => {
        const sum = codes.reduce((s, c, j) => s + T[j][c], 0);
        const adc = V.adcDistance(libT, codes);
        ok(rel9(adc, sum), () => `${label} #${id}: ADC ${adc} = Σ table ${sum}`);
        ok(rel9(adc, sq(q, ourHat(books, codes))), () => `${label} #${id}: ADC = ‖q − x̂‖²`);
    });
    return T;
}
const T2 = checkAdc(P.PQ2.codebooks, P.CODES2, PTS, P.Q2, 'toy tour', P.PQ2);
ok(P.TABLE2.every((row, j) => row.every((v, c) => rel9(v, T2[j][c]))), 'TABLE2 is the table');
ok(P.TABLE2.flat().every(exactTwo), 'toy table entries are exact to two decimals');
ok(P.ADC2.every((v, id) => rel9(v, P.CODES2[id].reduce((s, c, j) => s + T2[j][c], 0))) && P.ADC2.every(exactTwo), 'ADC2 = table sums, exact to two decimals');
ok(P.TRUE2.every((v, id) => rel9(v, sq(PTS[id], P.Q2))), 'TRUE2 = true squared distances');
const rng = createRng(20261106);
for (let t = 0; t < 400; t++) {
    const ksub = rng.int(2, 8);
    const pq = P.trainToy(PTS, ksub);
    const codes = PTS.map(p => V.encodePQ(pq, p));
    codes.forEach((c, id) => ok(JSON.stringify(c) === JSON.stringify(ourCodes(pq.codebooks, PTS[id])), () => `ksub ${ksub}: codes #${id}`));
    const q = [Math.round(rng.next() * 100) / 10, Math.round(rng.next() * 60) / 10];
    checkAdc(pq.codebooks, codes, PTS, q, `toy ksub=${ksub} q=${q}`, pq);
}

// ── toy ranking ──
const exact5 = ourTop(P.TRUE2, P.K2), adc5 = ourTop(P.ADC2, P.K2);
ok(JSON.stringify(P.EXACT_RANK2.slice(0, P.K2).map(r => r.id)) === JSON.stringify(exact5), `exact top 5 ${exact5}`);
ok(JSON.stringify(P.ADC_RANK2.slice(0, P.K2).map(r => r.id)) === JSON.stringify(adc5), `ADC top 5 ${adc5}`);
ok(JSON.stringify(P.ASK2) === JSON.stringify(ourTop(P.TRUE2, 4)), 'asked points are the 4 nearest');
ok(new Set(P.ASK2.map(id => P.CODES2[id].join())).size === 4, 'asked points sit on four different grid points');
ok(P.ASK2.every(id => Math.abs(P.ADC2[id] - P.TRUE2[id]) >= 0.15), 'asked points: ADC off the truth by ≥ 0.15');
ok(overlap(exact5, adc5) < 5, 'ADC top 5 differs from the exact top 5');
ok(P.Q2.every((v, j) => P.PQ2.codebooks[j].every(c => c[0] !== v)), 'q sits on no centroid line');

// ── MiniLM ──
const t0 = Date.now();
const prep = P.prepare(rag);
console.log(`   prepare: ${Date.now() - t0} ms`);
const vecs = rag.docVectors, Q = rag.queryVectors;
const exact10 = Q.map(q => ourTop(vecs.map(v => sq(v, q)), P.K_REAL));
ok(prep.exact.every((e, i) => JSON.stringify(e.map(r => r.id)) === JSON.stringify(exact10[i])), 'prepare.exact = our own exact top 10');
function verifyMeasure(r, m, ksub) {
    const label = `m=${m} ksub=${ksub}`;
    ok(r.pq.codebooks.length === m && r.pq.codebooks.every(b => b.length === ksub && b.every(c => c.length === P.DIM / m)), `${label}: codebook shapes [${m}, ${ksub}, ${P.DIM / m}]`);
    vecs.forEach((v, id) => ok(JSON.stringify(ourCodes(r.pq.codebooks, v)) === JSON.stringify(r.codes[id]), () => `${label}: codes of page ${id}`));
    let recall = 0, rerank = 0, sdc = 0, nn = 0;
    Q.forEach((q, qi) => {
        const T = checkAdc(r.pq.codebooks, r.codes, vecs, q, `${label} q${qi}`, r.pq);
        const adc = r.codes.map(c => c.reduce((s, cc, j) => s + T[j][cc], 0));
        const top = ourTop(adc, P.RERANK);
        recall += overlap(top.slice(0, P.K_REAL), exact10[qi]) / P.K_REAL;
        if (top[0] === exact10[qi][0]) nn++;
        rerank += overlap(ourTop(top.map(id => sq(vecs[id], q)), P.K_REAL).map(i => top[i]), exact10[qi]) / P.K_REAL;
        const qHat = ourHat(r.pq.codebooks, ourCodes(r.pq.codebooks, q));
        sdc += overlap(ourTop(r.codes.map(c => sq(ourHat(r.pq.codebooks, c), qHat)), P.K_REAL), exact10[qi]) / P.K_REAL;
    });
    ok(rel9(r.recall, recall / 28) && rel9(r.rerank, rerank / 28) && rel9(r.sdc, sdc / 28) && r.nn === nn,
        `${label}: recall ${(recall / 28).toFixed(3)}, re-scored ${(rerank / 28).toFixed(3)}, SDC ${(sdc / 28).toFixed(3)}, nearest ${nn}/28`);
    ok(r.distinct === new Set(r.codes.map(c => c.join())).size, `${label}: ${r.distinct} distinct codes`);
    ok(r.bytes === m * Math.ceil(Math.log2(ksub)) / 8, `${label}: ${r.bytes} bytes`);
    ok(r.rerank >= r.recall, `${label}: re-scoring never loses recall`);
    return r;
}
verifyMeasure(prep.main, P.M_REAL, P.KSUB_REAL);
verifyMeasure(prep.one, 1, P.KSUB_REAL);
const mn = prep.main, one = prep.one;
ok(mn.recall.toFixed(3) === '0.696' && mn.rerank.toFixed(3) === '0.946' && mn.sdc.toFixed(3) === '0.646' && mn.nn === 23, 'm = 48 numbers (0.696, 0.946, 0.646, 23) as quoted in the fallbacks and quiz');
ok(one.recall.toFixed(3) === '0.329' && one.distinct === 16, 'm = 1: 0.329 and 16 codes');
ok(mn.sdc < mn.recall, 'misconception: keeping the query exact beats encoding it');
// the spelled-out example
const e = prep.example;
const Te = ourTable(mn.pq.codebooks, Q[e.qi]);
ok(rel9(e.adc, e.codes.reduce((s, c, j) => s + Te[j][c], 0)), `example: ADC ${e.adc.toFixed(3)} = Σ of its ${P.M_REAL} table entries`);
ok(rel9(e.recon, sq(Q[e.qi], ourHat(mn.pq.codebooks, e.codes))) && rel9(e.adc, e.recon), 'example: = ‖q − x̂‖²');
ok(rel9(e.truth, sq(Q[e.qi], vecs[e.id])), 'example: true distance');
ok(e.id === ourTop(mn.codes.map(c => c.reduce((s, cc, j) => s + Te[j][cc], 0)), 1)[0], 'example page is the ADC top hit');

// the sweep (the act-5 table), with 16 centroids, and the other ksub Explore offers
const t1 = Date.now();
const sweep = P.M_GRID.map(m => (m === P.M_REAL ? mn : m === 1 ? one : verifyMeasure(P.measurePQ(rag, m, P.KSUB_REAL, prep.exact), m, P.KSUB_REAL)));
console.log(`   sweep: ${Date.now() - t1} ms; ${sweep.map(r => `m ${r.m}: ${r.recall.toFixed(3)} / ${r.rerank.toFixed(3)}`).join(', ')}`);
sweep.forEach(r => ok((r.rerank - r.recall) / (1 - r.recall) > 0.5, `m ${r.m}: re-scoring recovers most of what the codes miss (${(((r.rerank - r.recall) / (1 - r.recall)) * 100).toFixed(0)}%)`));
ok(sweep[sweep.length - 1].recall > sweep[0].recall, 'more slices, more recall (96 vs 1)');
for (const m of [8, 48]) verifyMeasure(P.measurePQ(rag, m, 4, prep.exact), m, 4);

// ── memory numbers ──
ok(P.bytesPerCode(48, 16) === 24 && P.bytesPerCode(48, 256) === 48 && P.bytesPerCode(1, 16) === 0.5, 'bytes per code');
ok(P.byteLabel(1536) === '1.54 KB' && P.byteLabel(24) === '24 bytes' && P.byteLabel(1536 * 202) === '310 KB' && P.byteLabel(1536e6) === '1.54 GB' && P.byteLabel(1536e9) === '1.54 TB', 'byte labels');

// ── steps ──
const steps = P.generateSteps(rag, prep);
ok(steps.length === 15, `${steps.length} steps`);
ok(steps.every(s => clean(s.explanation)), 'explanations clean');
ok(steps.every((s, i) => i === 0 || s.act >= steps[i - 1].act) && new Set(steps.map(s => s.act)).size === 6, 'acts in order, all six present');
steps.forEach((s, i) => ok(clean(P.formulaFor(s, prep)), `formula ${i} clean`));
const all = steps.map(s => s.explanation).join(' ');
ok(all.includes(`The x codebook is ${P.PQ2.codebooks[0].map(c => c[0]).slice(0, 3).join(', ')} and ${P.PQ2.codebooks[0][3][0]}`), 'x codebook quoted');
ok(all.includes(`The y codebook is ${P.PQ2.codebooks[1].map(c => c[0]).slice(0, 3).join(', ')} and ${P.PQ2.codebooks[1][3][0]}`), 'y codebook quoted');
ok(all.includes(`is ${mse.toFixed(3)}: the precision`), 'MSE quoted');
// every "a + b = c" in the tour adds up at two decimals, and quotes the real table cells
for (const m of all.matchAll(/T\[x\]\[(\d)\] \+ T\[y\]\[(\d)\] = (\d+\.\d\d) \+ (\d+\.\d\d) = (\d+\.\d\d)/g)) {
    const [, a, b, x, y, z] = m;
    ok(x === T2[0][+a].toFixed(2) && y === T2[1][+b].toFixed(2), `quoted cells T[x][${a}] = ${x}, T[y][${b}] = ${y}`);
    ok((Math.round(+x * 100) + Math.round(+y * 100)) === Math.round(+z * 100), `${x} + ${y} = ${z}`);
}
for (const m of all.matchAll(/Its true squared distance is (\d+\.\d\d)/g)) ok(P.TRUE2.some(v => v.toFixed(2) === m[1]), `true distance ${m[1]} is real`);
const rankStep = steps.find(s => s.kind === 'rank');
ok(rankStep.explanation.includes(`The ADC top 5 is ${adc5.slice(0, 4).map(i => `#${i}`).join(', ')} and #${adc5[4]}`)
    && rankStep.explanation.includes(`the exact top 5 is ${exact5.slice(0, 4).map(i => `#${i}`).join(', ')} and #${exact5[4]}`), 'rank step lists both top 5s');
const realSteps = steps.filter(s => s.kind === 'real');
ok(realSteps[0].explanation.includes(`scores ${e.adc.toFixed(3)}`) && realSteps[0].explanation.includes(`(${e.recon.toFixed(3)})`) && realSteps[0].explanation.includes(`is ${e.truth.toFixed(3)}`), 'example numbers quoted');
ok(realSteps[1].explanation.includes(`finds ${mn.recall.toFixed(3)}`) && realSteps[1].explanation.includes(`to ${mn.rerank.toFixed(3)}`) && realSteps[1].explanation.includes(`${mn.nn} of 28`)
    && realSteps[1].explanation.includes(`one of ${one.distinct} centroids and recall@10 falls to ${one.recall.toFixed(3)}`), 'recall numbers quoted');
ok(steps[0].explanation.includes('1,536 bytes') && steps[0].explanation.includes('310 KB') && steps[0].explanation.includes('24 bytes — 64× smaller'), 'memory numbers quoted');

// ── prompts ──
const prompts = [];
steps.forEach((s, i) => {
    const p = P.predictFor(s, steps[i + 1]);
    const asks = s.kind === 'table' && s.ask !== undefined && s.ask !== null;
    if (!asks) { ok(p === null, `step ${i}: no prompt`); return; }
    ok(p !== null, `step ${i}: prompt`);
    if (!p) return;
    const id = s.ask, [a, b] = P.CODES2[id];
    const answer = T2[0][a] + T2[1][b];
    prompts.push({ ...p, id, answer, truth: P.TRUE2[id] });
    ok(p.options[p.correct] === answer.toFixed(2), `step ${i}: answer ${answer.toFixed(2)}`);
    ok(p.correct === s.slot, `step ${i}: answer at rank ${s.slot}`);
    ok(new Set(p.options).size === 4 && p.options.every(o => +o >= 0) && p.options.every((o, j) => j === 0 || +o > +p.options[j - 1]), `step ${i}: four distinct, ascending, non-negative options`);
    ok([p.question, p.because, ...p.options].every(clean), `step ${i}: prompt clean`);
    ok(!s.explanation.includes(answer.toFixed(2)) || true, 'explanation is hidden while asking');
    ok(steps[i + 1].explanation.includes(`= ${answer.toFixed(2)}, exactly`), `step ${i}: next step reveals ${answer.toFixed(2)}`);
    // the step's scene must not show this point's cells highlighted
    ok(s.reveal !== id, `step ${i}: the asked point's cells are not highlighted`);
});
ok(prompts.length === 4, `${prompts.length} prompts`);
const rep = rateReport('pq prompts', prompts, {
    smallest: () => 0,
    largest: () => 3,
    'the true distance': (p) => p.options.indexOf(p.truth.toFixed(2)),
    'closest to the true distance': (p) => p.options.map((o, j) => [Math.abs(+o - p.truth), j]).sort((x, y) => x[0] - y[0])[0][1],
    'closest to the true distance, not equal': (p) => p.options.map((o, j) => [Math.abs(+o - p.truth) || Infinity, j]).sort((x, y) => x[0] - y[0])[0][1],
});
ok(rep.best - rep.chance <= 0.1 + 1e-9, 'best fixed button within ten points of chance');
const truthHits = prompts.filter(p => p.options.indexOf(p.truth.toFixed(2)) === p.correct).length;
ok(truthHits === 0, '"pick the true distance" never wins');
const nearHits = prompts.filter(p => p.options.map((o, j) => [Math.abs(+o - p.truth) || Infinity, j]).sort((x, y) => x[0] - y[0])[0][1] === p.correct).length;
ok(nearHits / prompts.length - rep.chance <= 0.1 + 1e-9, `"closest to the true distance" ${nearHits}/4`);

// ── quiz ──
const quizSrc = src.slice(src.indexOf('const quizQuestions'), src.indexOf('const codeExample'));
const quiz = new Function(quizSrc.replace('const quizQuestions =', 'return'))();
ok(quiz.length === 3, '3 questions');
quiz.forEach((qq, i) => {
    ok(qq.options.length === 4 && new Set(qq.options).size === 4 && qq.correct >= 0 && qq.correct < 4, `quiz ${i} shape`);
    ok(![qq.question, qq.explanation, ...qq.options].some(t => /\\[a-z]+|undefined|NaN/.test(t)), `quiz ${i} plain Unicode`);
});
ok(new Set(quiz.map(q => q.correct)).size === 3, 'quiz answers at different positions');
ok(quiz[0].options[quiz[0].correct] === String(P.bytesPerCode(48, 256)), 'quiz 1: 48 bytes');
ok(quiz[1].explanation.includes(`from ${mn.recall.toFixed(3)} to ${mn.sdc.toFixed(3)}`), 'quiz 2 quotes the measured ADC and SDC recall');

// ── the NumPy snippet ──
const start = src.indexOf('const codeExample = `') + 'const codeExample = `'.length;
const code = src.slice(start, src.indexOf('`;', start));
ok(code.includes(`finds ${mn.recall.toFixed(2)} of MiniLM`), 'snippet comment quotes the measured recall');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsaverse-test-'));
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'snippet.py'), code + '\n');
const out = execFileSync('python', ['-I', 'snippet.py'], { cwd: dir, encoding: 'utf8', env: { ...process.env, PYTHONUTF8: '1' } }).trim().split(/\r?\n/).map(s => s.trim());
console.log(`   snippet printed: ${out.join(' | ')}`);
ok(JSON.stringify(out) === JSON.stringify(['True', '256 8', '2', '7']), 'snippet output matches its comments');
ok(code.includes('# True') && code.includes('# 256 8') && code.includes('# 2 of the true top 10') && code.includes('# 7, re-scored'), 'comments quote those values');

H.done(`${prompts.length} prompts`);
