// Nearest-Neighbor Search page: node nearest-neighbor-search.test.mjs <repo root>
// Ground truth is computed here without lib/ml/vectorIndex: neighbours by a
// full sort on our own Euclidean distance, cells by our own nearest-centroid
// assignment, probed cells by our own centroid ranking, recall by set overlap.
// The headline test: IVF with nprobe = nlist returns exactly brute force,
// on the 2D toy for every nlist and on all 28 MiniLM questions.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { slicePage, harness, clean, rateReport, loadRag } from './_slice.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = process.argv[2] ?? process.cwd();
const H = harness('nearest-neighbor-search');
const { ok } = H;
const V = await import(pathToFileURL(path.join(root, 'lib/ml/vectorIndex.js')).href);
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);
const rel = 'app/rag-and-vector-search/nearest-neighbor-search/page.js';
const src = fs.readFileSync(path.join(root, rel), 'utf8');
const P = await slicePage(root, rel, {
    name: 'nearest-neighbor-search',
    imports: [
        ['{ bruteForce, buildIVF, searchIVF, recallAtK }', 'lib/ml/vectorIndex.js'],
        ['{ rankedChoices }', 'lib/ml/predictChoices.js'],
        ['{ createRng }', 'lib/random.js'],
    ],
    icons: ['Compass', 'MousePointer2', 'Target', 'Network', 'Grid3x3', 'Radar', 'Database', 'ListChecks', 'RotateCcw', 'Crosshair', 'Check', 'X'],
    exports: ['K', 'N2', 'NLIST2', 'NLIST_REAL', 'K_REAL', 'PROBES', 'PROBE_SLOTS', 'POINTS', 'IVF2', 'Q2', 'ASK_IDS', 'RANKED2', 'SCAN', 'EVENTS',
        'makePoints', 'heapScan', 'voronoi', 'rankCells', 'prepare', 'generateSteps', 'predictFor', 'formulaFor', 'ACTS'],
});
const rag = await loadRag(root);

// ── exports ──
const exportLines = src.split('\n').filter(l => /^export /.test(l));
ok(exportLines.length === 1 && /^export default function NearestNeighborSearchPage/.test(exportLines[0]), 'page.js exports only its default component');

// ── independent helpers ──
const dist = (a, b) => { let s = 0; for (let j = 0; j < a.length; j++) s += (a[j] - b[j]) ** 2; return Math.sqrt(s); };
const exactTop = (pts, q, k) => pts.map((p, id) => ({ id, d: dist(p, q) })).sort((a, b) => a.d - b.d || a.id - b.id).slice(0, k);
const nearestCentroid = (cents, x) => { let b = 0; for (let c = 1; c < cents.length; c++) if (dist(cents[c], x) < dist(cents[b], x)) b = c; return b; };
const overlap = (a, b) => { const B = new Set(b); return a.filter(x => B.has(x)).length; };

// ── the 2D points ──
ok(P.POINTS.length === P.N2, `${P.POINTS.length} points`);
ok(P.POINTS.every(([x, y]) => x >= 0.4 && x <= 9.6 && y >= 0.4 && y <= 5.6 && Math.abs(x * 10 - Math.round(x * 10)) < 1e-9 && Math.abs(y * 10 - Math.round(y * 10)) < 1e-9), 'points inside the plane, one decimal');
let minSep = Infinity;
P.POINTS.forEach((a, i) => P.POINTS.forEach((b, j) => { if (j > i) minSep = Math.min(minSep, dist(a, b)); }));
ok(minSep >= 0.5 - 1e-9, `minimum separation ${minSep.toFixed(2)}`);
ok(JSON.stringify(P.makePoints(1, 40)) === JSON.stringify(P.POINTS), 'points reproduce from the seed');

// ── the heap: exact on many queries, invariants on every step ──
const rng = createRng(20261106);
let heapChecks = 0;
for (let t = 0; t < 600; t++) {
    const q = [rng.next() * 10, rng.next() * 6];
    const k = rng.int(1, 8);
    const scan = P.heapScan(P.POINTS, q, k);
    const truth = exactTop(P.POINTS, q, k);
    ok(JSON.stringify(scan.result.map(r => r.id)) === JSON.stringify(truth.map(r => r.id)), () => `heap top ${k} at ${q}`);
    const bf = V.bruteForce(P.POINTS, q, k).results.map(r => r.id);
    ok(JSON.stringify(bf) === JSON.stringify(truth.map(r => r.id)), () => `bruteForce top ${k} at ${q}`);
    ok(scan.rootChecks === P.N2 - k, 'one root check per point after the fill');
    scan.log.forEach((e, i) => {
        const h = e.heap;
        ok(h.length === Math.min(i + 1, k), 'heap size');
        for (let c = 1; c < h.length; c++) {
            const p = (c - 1) >> 1;
            ok(h[p].dist > h[c].dist || (h[p].dist === h[c].dist && h[p].id > h[c].id), 'max-heap order');
        }
        if (i < k) ok(e.action === 'push', 'fill pushes');
        else {
            const enters = e.dist < e.rootBefore.dist || (e.dist === e.rootBefore.dist && e.id < e.rootBefore.id);
            ok(e.action === (enters ? 'replace' : 'skip'), 'enters iff closer than the root');
            if (enters) ok(!h.some(x => x.id === e.rootBefore.id), 'the root is evicted');
        }
        heapChecks++;
    });
}
console.log(`   heap: 600 random queries, ${heapChecks} logged steps`);

// ── the tour's scan ──
const S = P.SCAN;
const entries = S.log.filter(e => e.action === 'replace');
const skips = S.log.filter(e => e.action === 'skip');
console.log(`   scan at q = (${P.Q2}): ${entries.length} entries, ${skips.length} skips, ${S.swaps} swaps`);
const asked = P.EVENTS;
ok(asked.every((e, i) => e.id === P.ASK_IDS[i] && (i === 0 || e.id > asked[i - 1].id) && e.id >= P.K), 'asked points in scan order, after the fill');
ok(asked.filter(e => e.action === 'replace').length === 4 && asked.filter(e => e.action === 'skip').length === 4, 'asks 4 entries and 4 rejections');
ok(asked.every(e => Math.abs(e.dist - e.rootBefore.dist) >= 0.1 - 1e-9 && e.dist.toFixed(2) !== e.rootBefore.dist.toFixed(2)), 'no near-ties with the root');

// ── IVF on the toy: probed cells, cost, nprobe = nlist equals brute force ──
let ivfChecks = 0;
for (let nlist = 2; nlist <= 10; nlist++) {
    const ivf = V.buildIVF(P.POINTS, nlist, { seed: 1 });
    ok(ivf.lists.reduce((a, l) => a + l.length, 0) === P.N2, `nlist ${nlist}: every point filed once`);
    P.POINTS.forEach((p, id) => ok(ivf.assign[id] === nearestCentroid(ivf.centroids, p) && ivf.lists[ivf.assign[id]].includes(id), `nlist ${nlist}: #${id} filed under its nearest centroid`));
    const r2 = createRng(nlist);
    for (let t = 0; t < 120; t++) {
        const q = [r2.next() * 10, r2.next() * 6];
        const k = r2.int(1, 8);
        const truth = exactTop(P.POINTS, q, k).map(r => r.id);
        const order = ivf.centroids.map((c, id) => ({ id, d: dist(c, q) })).sort((a, b) => a.d - b.d || a.id - b.id).map(c => c.id);
        for (let np = 1; np <= nlist; np++) {
            const res = V.searchIVF(ivf, P.POINTS, q, k, np);
            const probed = order.slice(0, np);
            ok(new Set(res.probed).size === np && probed.every(c => res.probed.includes(c)), 'probes the nearest cells');
            const pool = probed.flatMap(c => ivf.lists[c]);
            ok(res.comparisons === nlist + pool.length, 'cost = nlist + points in probed cells');
            const mine = exactTop(pool.map(i => P.POINTS[i]), q, k).map(r => pool[r.id]);
            ok(JSON.stringify(res.results.map(r => r.id)) === JSON.stringify(mine), 'IVF = exact search within the probed cells');
            const rec = V.recallAtK(res.results, truth.map(id => ({ id })));
            ok(Math.abs(rec - overlap(mine, truth) / Math.min(k, P.N2)) < 1e-12, 'recall');
            if (np === nlist) ok(JSON.stringify(res.results.map(r => r.id)) === JSON.stringify(truth), () => `nlist ${nlist}: nprobe = nlist is brute force`);
            ivfChecks++;
        }
    }
}
console.log(`   toy IVF: ${ivfChecks} searches over nlist 2–10`);

// The border query: one cell loses most of the answer, two get it all.
{
    const truth = exactTop(P.POINTS, P.Q2, P.K).map(r => r.id);
    const r1 = V.searchIVF(P.IVF2, P.POINTS, P.Q2, P.K, 1).results.map(r => r.id);
    const r2 = V.searchIVF(P.IVF2, P.POINTS, P.Q2, P.K, 2).results.map(r => r.id);
    console.log(`   border query (${P.Q2}): nprobe 1 finds ${overlap(r1, truth)}/5, nprobe 2 finds ${overlap(r2, truth)}/5; sizes ${P.IVF2.lists.map(l => l.length).join(',')}`);
    const r3 = V.searchIVF(P.IVF2, P.POINTS, P.Q2, P.K, 3).results.map(r => r.id);
    ok(overlap(r1, truth) === 2 && overlap(r2, truth) === 5 && overlap(r3, truth) === 5, 'border query: 2 of 5 at nprobe 1, all 5 at nprobe 2 and 3');
    ok(!r1.includes(truth[0]), 'nprobe 1 misses the nearest point');
    ok(src.includes('one cell gives {Math.round(recallAtK('), 'misconception reads the toy number live');
}

// Voronoi cells: a random point lies in the polygon of its nearest centroid.
{
    const cells = P.voronoi(P.IVF2.centroids);
    const inside = (poly, [x, y]) => {
        let s = 0;
        for (let i = 0; i < poly.length; i++) {
            const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length];
            const c = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
            if (Math.abs(c) < 1e-9) continue;
            if (s === 0) s = Math.sign(c); else if (Math.sign(c) !== s) return false;
        }
        return true;
    };
    const area = (poly) => Math.abs(poly.reduce((a, p, i) => { const q = poly[(i + 1) % poly.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
    ok(Math.abs(cells.reduce((a, c) => a + area(c), 0) - 60) < 1e-6, 'cells tile the 10 × 6 plane');
    const r3 = createRng(7);
    for (let t = 0; t < 3000; t++) {
        const x = [r3.next() * 10, r3.next() * 6];
        const c = nearestCentroid(P.IVF2.centroids, x);
        ok(inside(cells[c], x), () => `point ${x} in cell ${c}`);
    }
}

// ── MiniLM: nprobe = nlist equals brute force on every question ──
const prep = P.prepare(rag);
ok(rag.docs.length === 202 && rag.dims === 384 && rag.queries.length === 28, 'corpus is 202 × 384, 28 questions');
const curveMine = Array.from({ length: P.NLIST_REAL }, () => ({ recall: 0, cost: 0 }));
let nnOut = 0;
rag.queryVectors.forEach((q, qi) => {
    const truth = exactTop(rag.docVectors, q, P.K_REAL).map(r => r.id);
    ok(JSON.stringify(prep.exact[qi].map(r => r.id)) === JSON.stringify(truth), `q${qi}: exact top 10`);
    const order = prep.ivf.centroids.map((c, id) => ({ id, d: dist(c, q) })).sort((a, b) => a.d - b.d || a.id - b.id).map(c => c.id);
    for (let np = 1; np <= P.NLIST_REAL; np++) {
        const res = V.searchIVF(prep.ivf, rag.docVectors, q, P.K_REAL, np);
        const pool = order.slice(0, np).flatMap(c => prep.ivf.lists[c]);
        const rec = overlap(res.results.map(r => r.id), truth) / P.K_REAL;
        ok(Math.abs(prep.recall[qi][np - 1] - rec) < 1e-12, `q${qi} nprobe ${np}: recall`);
        ok(prep.cost[qi][np - 1] === P.NLIST_REAL + pool.length, `q${qi} nprobe ${np}: cost`);
        curveMine[np - 1].recall += rec / 28;
        curveMine[np - 1].cost += (P.NLIST_REAL + pool.length) / 28;
        if (np === 1 && !res.results.some(r => r.id === truth[0])) nnOut++;
        if (np === P.NLIST_REAL) ok(JSON.stringify(res.results.map(r => r.id)) === JSON.stringify(truth), `q${qi}: nprobe = nlist is brute force`);
    }
});
prep.curve.forEach((c, i) => ok(Math.abs(c.recall - curveMine[i].recall) < 1e-12 && Math.abs(c.cost - curveMine[i].cost) < 1e-9, `curve ${i + 1}`));
ok(prep.nnOut === nnOut, `nearest page outside the nearest cell: ${nnOut}`);
console.log(`   MiniLM recall@10 by nprobe: ${prep.curve.map(c => c.recall.toFixed(3)).join(' ')}`);
console.log(`   MiniLM cost by nprobe: ${prep.curve.map(c => c.cost.toFixed(1)).join(' ')}; nn outside cell ${nnOut}/28; cells ${Math.min(...prep.sizes)}–${Math.max(...prep.sizes)}`);
ok(prep.curve[0].recall < 0.5 && prep.curve[4].recall > 0.9, 'recap: one cell under 0.5, five over 0.9');
ok(prep.curve[P.NLIST_REAL - 1].recall === 1, 'nprobe 16 recall exactly 1');
ok(src.includes(`{prep ? prep.nnOut : ${nnOut}}`) && src.includes(`'${prep.curve[0].recall.toFixed(3)}'`), 'misconception fallbacks equal the measured numbers');

// ── steps ──
const steps = P.generateSteps(rag, prep);
ok(steps.length > 10, `${steps.length} steps`);
ok(P.ACTS.every(a => steps.some(s => s.act === a.id)), 'every act has steps');
steps.forEach((s, i) => {
    ok(clean(s.explanation), () => `step ${i} explanation: ${s.explanation}`);
    const f = P.formulaFor(s, prep);
    ok(clean(f), () => `step ${i} formula: ${f}`);
});
const scanSteps = steps.filter(s => s.kind === 'scan');
ok(scanSteps.length === P.EVENTS.length + 2, 'scan steps: fill, one per asked point, done');
// Between stops, every entry is named and the count of skips is right.
{
    const stops = [P.K - 1, ...P.ASK_IDS, P.N2];
    scanSteps.slice(1).forEach((st, i) => {
        const from = stops[i] + 1, to = stops[i + 1];
        if (from === P.K && i === 0) { /* first stop: no earlier stop */ }
        const ins = S.log.slice(from, to).filter(e => e.action === 'replace');
        ins.forEach(e => ok(st.explanation.includes(`#${e.id}`) && /entered/.test(st.explanation), () => `stretch ${from}–${to - 1} names entry #${e.id}`));
        const rest = to - from - ins.length;
        if (to - from > 1 && ins.length && rest) ok(st.explanation.includes(`the other ${rest} point`), () => `stretch ${from}–${to - 1}: ${rest} skipped`);
        if (to - from > 0 && !ins.length) ok(/farther than the root: one comparison( each)?, then skipped/.test(st.explanation), () => `stretch ${from}–${to - 1}: all skipped`);
        st.heap && ok(JSON.stringify(st.heap) === JSON.stringify(S.log[Math.min(to, P.N2) - 1].heap), () => `heap shown at stop ${to}`);
    });
}
// The outcome of a shown point is told on the step after it, never on its own step.
scanSteps.forEach((s, i) => {
    if (!s.candidate) return;
    const e = s.candidate;
    ok(!s.explanation.includes(`#${e.id} entered`) && !s.explanation.includes(`#${e.id} stayed out`), `step for #${e.id} hides its outcome`);
    const next = scanSteps[i + 1];
    ok(next.explanation.includes(e.action === 'replace' ? `#${e.id} entered` : `#${e.id} stayed out`), `step after #${e.id} tells its outcome`);
    if (e.action === 'replace') ok(next.explanation.includes(`replaced #${e.rootBefore.id}`) && next.explanation.includes(e.moved ? `sank ${e.moved} level` : 'stayed there') && next.explanation.includes(`new root is #${e.heap[0].id} at ${e.heap[0].dist.toFixed(2)}`) && !next.explanation.includes('sank 0'), 'entry text names the evicted root, the swaps and the new root');
    ok(s.root.id === e.rootBefore.id && s.explanation.includes(s.root.dist.toFixed(2)) && s.explanation.includes(e.dist.toFixed(2)), 'step shows both distances');
});
{
    const done = scanSteps[scanSteps.length - 1];
    ok(done.done && done.explanation.includes(`${skips.length} points were turned away`) && done.explanation.includes(`${entries.length} got in`) && done.explanation.includes(`${S.swaps} swaps`), 'done step counts');
    ok(JSON.stringify(done.heap.map(h => h.id).sort((a, b) => a - b)) === JSON.stringify(exactTop(P.POINTS, P.Q2, P.K).map(r => r.id).sort((a, b) => a - b)), 'final heap holds the exact 5');
}
const probeSteps = steps.filter(s => s.kind === 'probe');
ok(JSON.stringify(probeSteps.map(s => s.nprobe)) === JSON.stringify(P.PROBES), 'probe steps 1, 2, 3, 6');
probeSteps.forEach(s => {
    const truth = exactTop(P.POINTS, P.Q2, P.K).map(r => r.id);
    ok(s.hits === overlap(s.result.results.map(r => r.id), truth), `nprobe ${s.nprobe}: hits`);
    ok(s.explanation.includes(`${s.result.comparisons} distances in all`), `nprobe ${s.nprobe}: cost in text`);
    if (s.nprobe > 1 && s.nprobe < P.NLIST2) ok(s.result.comparisons < P.N2 && s.hits === P.K, `nprobe ${s.nprobe}: all found, cheaper than brute force`);
});
ok(probeSteps[probeSteps.length - 1].result.comparisons === P.N2 + P.NLIST2, 'nprobe 6 costs 46');
{
    const real = steps.filter(s => s.kind === 'real');
    ok(real[0].explanation.includes(prep.curve[0].recall.toFixed(3)) && real[1].explanation.includes(`${nnOut} of the 28`), 'real-vector steps quote the measurements');
    const scale = steps.find(s => s.kind === 'scale');
    ok(scale.explanation.includes('77,568') && P.formulaFor(scale, prep).includes('77{,}568'), 'scale step: 202 × 384 = 77,568');
}

// ── predict prompts ──
const prompts = [];
steps.forEach((s, i) => {
    const pr = P.predictFor(s, steps[i + 1]);
    if (!pr) return;
    ok(new Set(pr.options).size === pr.options.length, 'distinct labels');
    ok([pr.question, pr.because, ...pr.options].every(clean), () => `clean prompt: ${pr.question}`);
    const next = steps[i + 1];
    if (s.kind === 'scan') {
        ok(pr.correct === (s.candidate.action === 'replace' ? 0 : 1), 'yes/no matches the heap');
        ok(next.explanation.includes(pr.correct === 0 ? 'entered' : 'stayed out'), 'next step agrees');
        prompts.push({ ...pr, kind: 'heap', e: s.candidate, root: s.root });
    } else {
        ok(Number(pr.options[pr.correct]) === next.result.comparisons, `count prompt nprobe ${next.nprobe}: ${pr.options[pr.correct]}`);
        const pool = P.RANKED2.slice(0, next.nprobe).reduce((a, c) => a + P.IVF2.lists[c.id].length, 0);
        ok(Number(pr.options[pr.correct]) === P.NLIST2 + pool, 'count prompt matches independent arithmetic');
        ok(pr.options.every((o, j) => j === 0 || Number(o) > Number(pr.options[j - 1])), 'ascending options');
        prompts.push({ ...pr, kind: 'count' });
    }
});
ok(prompts.length === 12, `${prompts.length} prompts`);
ok(steps.filter(s => s.kind === 'scan' && s.ask).length === 8, '8 heap prompts');
const heapPrompts = prompts.filter(p => p.kind === 'heap');
const countPrompts = prompts.filter(p => p.kind === 'count');
const { best, chance } = rateReport('all prompts', prompts);
ok(best - chance <= 0.1 + 1e-9, 'best fixed button within 10 points of chance');
rateReport('heap prompts', heapPrompts, {
    'later in the scan → no': p => (p.e.id >= 20 ? 1 : 0),
    'distance under 2 → yes': p => (p.e.dist < 2 ? 0 : 1),
    'distance under 1.5 → yes': p => (p.e.dist < 1.5 ? 0 : 1),
    'compare with the root (the rule)': p => (p.e.dist < p.root.dist ? 0 : 1),
});
rateReport('count prompts', countPrompts, {
    'smallest': () => 0, 'largest': () => 3,
});
// Every cut on scan position, distance or the root's distance, either way round,
// calls at most 5 of the 8 heap prompts right; only comparing with the root wins.
{
    let worst = { r: 0 };
    for (const [key, get] of [['position', p => p.e.id], ['distance', p => p.e.dist], ['root distance', p => p.root.dist]]) {
        const vals = [...new Set(heapPrompts.map(get))].sort((a, b) => a - b);
        for (const t of [-Infinity, ...vals.map(v => v + 1e-9)]) {
            const hits = heapPrompts.filter(p => (get(p) < t ? 0 : 1) === p.correct).length;
            for (const h of [hits, heapPrompts.length - hits]) if (h / heapPrompts.length > worst.r) worst = { r: h / heapPrompts.length, key, t };
        }
    }
    console.log(`   best one-number cut on the heap prompts: ${(100 * worst.r).toFixed(1)}% (${worst.key})`);
    ok(worst.r <= 0.625 + 1e-9, 'no one-number cut beats 5 of 8');
}

// ── quiz ──
const quizSrc = src.slice(src.indexOf('const quizQuestions'), src.indexOf('const codeExample'));
const quiz = new Function(quizSrc.replace('const quizQuestions =', 'return'))();
ok(quiz.length === 3, '3 questions');
quiz.forEach((qq, i) => {
    ok(qq.options.length === 4 && new Set(qq.options).size === 4 && qq.correct >= 0 && qq.correct < 4, `quiz ${i} shape`);
    ok(![qq.question, qq.explanation, ...qq.options].some(t => /\\[a-z]+|undefined|NaN/.test(t)), `quiz ${i} plain Unicode`);
});
ok(Number(quiz[1].options[quiz[1].correct].replace(/,/g, '')) === 1000 + 10 * 1000, 'quiz 2: 1,000 + 10 × 1,000 = 11,000');
console.log(`   quiz answers at ${quiz.map(qq => qq.correct).join(', ')}`);

// ── InCode snippet ──
const start = src.indexOf('const codeExample = `') + 'const codeExample = `'.length;
const code = src.slice(start, src.indexOf('`;', start));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsaverse-test-'));
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'snippet.py'), code + '\n');
const out = execFileSync('python', ['-I', 'snippet.py'], { cwd: dir, encoding: 'utf8', env: { ...process.env, PYTHONUTF8: '1' } }).trim().split(/\r?\n/).map(s => s.trim());
console.log(`   snippet printed: ${out.join(' | ')}`);
ok(JSON.stringify(out) === JSON.stringify(['True', '1 0.3 100', '4 1.0 412', '16 1.0 1016']), 'snippet output matches its comments');
ok(code.includes('# True') && code.includes('# 1 0.3 100') && code.includes('# 4 1.0 412') && code.includes('# 16 1.0 1016'), 'comments quote those values');

H.done(`${prompts.length} prompts`);
