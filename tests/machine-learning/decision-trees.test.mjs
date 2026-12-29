// Decision Trees — property suite.
// Ground truth: every split in every grown tree against an exhaustive search
// that enumerates each threshold and counts both sides by filtering; the
// brute-force depth-2 tree against an independent enumeration; routing,
// leaf labels, stopping rules and boxes rechecked; the greedy study
// recounted; every number in the step text recomputed.
import { loadPage, counter, clean, balance } from './_slice.mjs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const root = process.argv[2];
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);
const m = await loadPage(root, 'app/machine-learning/decision-trees/page.js', {
    libs: { 'lib/random.js': ['createRng', 'randomSeed'], 'lib/ml/datasets.js': ['makeDataset'] },
    exports: ['makeData', 'classCount', 'gini', 'tally', 'scanFeature', 'bestSplit', 'grow', 'route', 'accuracy', 'leaves', 'depthOf', 'prune',
        'bestDepth2', 'greedyStudy', 'xorExample', 'pickScanPrompts', 'arrangements', 'generateSteps', 'predictFor', 'formulaFor',
        'N_TRAIN', 'N_VAL', 'TOUR_DEPTH', 'DEPTHS', 'STUDY_RUNS', 'ASK_MARGIN', 'ASK_PER_SIDE', 'FEATURES', 'RANGE'],
});
const t = counter('decision-trees');
const avg = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const pctOf = (v) => `${Math.round(v * 100)}%`;
const fx = (v, d) => { const r = Number(v.toFixed(d)); return (Object.is(r, -0) ? 0 : r).toFixed(d).replace('-', '−'); };

// Independent pieces.
const giniOf = (labels, classes) => {
    if (!labels.length) return 0;
    let s = 0;
    for (let k = 0; k < classes; k++) { const p = labels.filter(l => l === k).length / labels.length; s += p * p; }
    return 1 - s;
};
function candidates(pts, idx, feat) {
    const vals = [...new Set(idx.map(i => pts[i][feat]))].sort((a, b) => a - b);
    return vals.slice(0, -1).map((v, j) => (v + vals[j + 1]) / 2);
}
function exhaustive(pts, idx, classes, minLeaf) {
    const all = [];
    for (const feat of ['x', 'y']) for (const thr of candidates(pts, idx, feat)) {
        const L = idx.filter(i => pts[i][feat] <= thr), R = idx.filter(i => pts[i][feat] > thr);
        if (L.length < minLeaf || R.length < minLeaf) continue;
        const w = (L.length * giniOf(L.map(i => pts[i].label), classes) + R.length * giniOf(R.map(i => pts[i].label), classes)) / idx.length;
        all.push({ feat, thr, w, L, R });
    }
    return all;
}
const errorsOf = (labels, classes) => {
    if (!labels.length) return 0;
    const c = Array.from({ length: classes }, (_, k) => labels.filter(l => l === k).length);
    return labels.length - Math.max(...c);
};

const rng = createRng(4242);
const SEEDS = [5, ...Array.from({ length: 40 }, () => rng.int(1, 1e9))];

// 1. Gini and the scan.
{
    const r = createRng(9);
    for (let i = 0; i < 2000; i++) {
        const c = Array.from({ length: r.int(2, 4) }, () => r.int(0, 12));
        const labels = c.flatMap((n, k) => Array(n).fill(k));
        t.ok(Math.abs(m.gini(c) - giniOf(labels, c.length)) < 1e-12, 'gini');
        if (labels.length) t.ok(m.gini(c) >= 0 && m.gini(c) <= 1 - 1 / c.length + 1e-12, 'gini range');
    }
}

// 2. Every split in every grown tree is the exhaustive best; stopping rules; routing; boxes.
let nodesChecked = 0;
for (const seed of SEEDS.slice(0, 20)) {
    for (const kind of ['moons', 'xor', 'circles', 'blobs']) {
        const data = m.makeData(seed, kind);
        const pts = data.train, classes = m.classCount(pts);
        for (const opts of [{ maxDepth: 1 }, { maxDepth: 3 }, {}, { minLeaf: 3 }, { maxDepth: 4, minLeaf: 2 }]) {
            const tree = m.grow(pts, opts);
            const maxDepth = opts.maxDepth ?? Infinity, minLeaf = opts.minLeaf ?? 1;
            let internal = 0;
            (function check(node, parentBox) {
                nodesChecked++;
                const labels = node.idx.map(i => pts[i].label);
                const counts = Array.from({ length: classes }, (_, k) => labels.filter(l => l === k).length);
                t.ok(node.counts.every((c, k) => c === counts[k]), 'node counts');
                t.ok(Math.abs(node.gini - giniOf(labels, classes)) < 1e-12, 'node gini');
                t.ok(node.label === counts.indexOf(Math.max(...counts)), 'majority label, ties to the lower class');
                if (parentBox) t.ok(node.box[0] >= parentBox[0] - 1e-12 && node.box[1] <= parentBox[1] + 1e-12 && node.box[2] >= parentBox[2] - 1e-12 && node.box[3] <= parentBox[3] + 1e-12, 'box nests');
                for (const i of node.idx) {
                    const p = pts[i];
                    if (p.x > m.RANGE[0] && p.x < m.RANGE[1] && p.y > m.RANGE[0] && p.y < m.RANGE[1]) t.ok(p.x >= node.box[0] - 1e-9 && p.x <= node.box[1] + 1e-9 && p.y >= node.box[2] - 1e-9 && p.y <= node.box[3] + 1e-9, 'point inside its box');
                }
                const cands = exhaustive(pts, node.idx, classes, minLeaf);
                if (node.split) {
                    internal++;
                    const best = Math.min(...cands.map(c => c.w));
                    t.ok(Math.abs(node.split.weighted - best) < 1e-12, () => `${kind} seed ${seed}: split is the exhaustive best (${node.split.weighted} vs ${best})`);
                    const first = cands.find(c => c.w < best + 1e-12);
                    t.ok(first.feat === node.split.f && Math.abs(first.thr - node.split.t) < 1e-12, 'ties go to x₁, then the smaller threshold');
                    t.ok(node.gini > 1e-12 && node.depth < maxDepth, 'only impure nodes above the limit split');
                    t.ok(node.left.idx.length === first.L.length && node.right.idx.length === first.R.length && node.left.idx.every(i => first.L.includes(i)), 'children are the split sides');
                    t.ok(node.left.depth === node.depth + 1 && node.right.depth === node.depth + 1, 'depths');
                    check(node.left, node.box); check(node.right, node.box);
                } else {
                    t.ok(node.gini < 1e-12 || node.depth >= maxDepth || cands.length === 0, () => `${kind} seed ${seed}: a leaf has a reason to stop`);
                }
            })(tree, null);
            t.ok(tree.internal === internal, 'breadth-first ranks cover every internal node');
            // Routing: every training point lands in the leaf that holds it.
            for (const [i, p] of pts.entries()) t.ok(m.route(tree, p).idx.includes(i), 'route');
            const acc = pts.filter(p => m.route(tree, p).label === p.label).length / pts.length;
            t.ok(Math.abs(acc - m.accuracy(tree, pts)) < 1e-12, 'accuracy');
            if (!opts.maxDepth && !opts.minLeaf) {
                const key = (p) => `${p.x},${p.y}`;
                const conflict = pts.some(p => pts.some(q => key(p) === key(q) && p.label !== q.label));
                if (!conflict) t.ok(m.accuracy(tree, pts) === 1, 'unlimited tree is perfect on its training points');
            }
        }
        // Training accuracy never falls as the depth limit rises.
        const accs = [1, 2, 3, 4, 5, 6, 8, Infinity].map(d => m.accuracy(m.grow(pts, { maxDepth: d }), pts));
        t.ok(accs.every((a, i) => i === 0 || a >= accs[i - 1] - 1e-12), 'training accuracy monotone in depth');
        // prune: shown = k keeps exactly the first k breadth-first splits.
        const full = m.grow(pts, { maxDepth: 3 });
        for (let k = 0; k <= full.internal; k++) {
            let count = 0;
            (function walk(n) { if (n.split) { count++; walk(n.left); walk(n.right); } })(m.prune(full, k));
            t.ok(count === k, 'prune keeps k splits');
        }
    }
}

// 3. Brute-force depth 2 against an independent enumeration.
let gaps = [];
for (const seed of SEEDS.slice(0, 15)) {
    for (const kind of ['xor', 'moons']) {
        const pts = m.makeData(seed, kind).train, classes = m.classCount(pts), idx = pts.map((_, i) => i);
        let bestE = Infinity;
        for (const c of exhaustive(pts, idx, classes, 1)) {
            const side = (S) => {
                let e = errorsOf(S.map(i => pts[i].label), classes);
                for (const d of exhaustive(pts, S, classes, 1)) e = Math.min(e, errorsOf(d.L.map(i => pts[i].label), classes) + errorsOf(d.R.map(i => pts[i].label), classes));
                return e;
            };
            bestE = Math.min(bestE, side(c.L) + side(c.R));
        }
        const b = m.bestDepth2(pts);
        const bE = Math.round((1 - m.accuracy(b, pts)) * pts.length);
        t.ok(bE === bestE, () => `${kind} seed ${seed}: brute-force depth 2 errors ${bE} vs ${bestE}`);
        t.ok(m.depthOf(b) <= 2, 'depth ≤ 2');
        const g = m.grow(pts, { maxDepth: 2 });
        t.ok(Math.round((1 - m.accuracy(g, pts)) * pts.length) >= bestE, 'greedy never beats brute force on training errors');
    }
}

// 4. The tour XOR example and the greedy study.
for (const seed of SEEDS) {
    const ex = m.xorExample(seed);
    gaps.push(ex.gap);
    t.ok(Math.abs(ex.gap - (m.accuracy(ex.brute, ex.data.val) - m.accuracy(ex.greedy, ex.data.val))) < 1e-12, 'example gap');
}
t.ok(Math.min(...gaps) >= 0.1, `every tour XOR example has a gap ≥ 10 points (min ${Math.min(...gaps).toFixed(3)})`);
{
    const st = m.greedyStudy();
    const r = createRng(31);
    const g = [], b = [];
    let worse = 0;
    for (let i = 0; i < st.runs; i++) {
        const d = m.makeData(r.int(1, 1e9), 'xor');
        const ga = m.accuracy(m.grow(d.train, { maxDepth: 2 }), d.val), ba = m.accuracy(m.bestDepth2(d.train), d.val);
        g.push(ga); b.push(ba); if (ga < ba - 0.05) worse++;
    }
    t.ok(Math.abs(avg(g) - st.greedy) < 1e-12 && Math.abs(avg(b) - st.brute) < 1e-12 && worse === st.worse, 'greedy study recount');
    t.ok(st.brute - st.greedy > 0.15 && st.worse > st.runs / 2, 'the study supports the claim');
    console.log(`greedy study: greedy depth 2 ${pctOf(st.greedy)}, brute-force depth 2 ${pctOf(st.brute)}, greedy > 5 points worse on ${st.worse}/${st.runs}`);
}

// 5. Steps, prompts and text.
const prompts = [], info = [];
let tours = 0;
for (const seed of [...SEEDS, ...Array.from({ length: 160 }, (_, i) => 1000 + i)]) {
    const steps = m.generateSteps(seed);
    const data = m.makeData(seed);
    const pts = data.train, idx = pts.map((_, i) => i);
    const scan = [...m.scanFeature(pts, idx, 'x', 2), ...m.scanFeature(pts, idx, 'y', 2)];
    tours++;
    let asked = { yes: 0, no: 0 };
    steps.forEach((s, i) => {
        t.ok(clean(s.explanation) && s.explanation.length > 30, () => `seed ${seed} step ${i}: explanation`);
        t.ok(clean(m.formulaFor(s)), () => `seed ${seed} step ${i}: formula ${m.formulaFor(s)}`);
        t.ok(!/\\(frac|tfrac|left|sum)/.test(s.explanation), 'no LaTeX in explanations');
        const p = m.predictFor(s, steps[i + 1]);
        if (s.askBeat) {
            t.ok(p, 'picture step asks');
            const c = scan[s.cand];
            const best = Math.min(...scan.slice(0, s.cand).map(o => o.weighted));
            const beats = c.weighted < best;
            t.ok(p.correct === (beats ? 0 : 1) && steps[i + 1].beats === beats, 'prompt answer is the recount');
            t.ok(Math.abs(c.weighted - best) >= m.ASK_MARGIN, 'only clear cases');
            t.ok(Math.abs(scan[s.bestJ].weighted - best) < 1e-12, 'best so far shown');
            t.ok(s.explanation.includes(fx(best, 3)) && !s.explanation.includes(fx(c.weighted, 3) + '.'), 'picture shows the best, not the answer');
            t.ok(new Set(p.options).size === p.options.length && p.options.every(clean) && clean(p.question) && clean(p.because), 'prompt text');
            prompts.push(p);
            info.push({ p, n: asked.yes + asked.no, feat: c.f, leftPure: m.gini(c.left) < 1e-12 || m.gini(c.right) < 1e-12, cand: s.cand, scanLen: scan.length });
            if (beats) asked.yes++; else asked.no++;
        } else t.ok(p === null, 'only picture steps ask');
        if (s.final && !s.xor) {
            const ex = exhaustive(pts, idx, 2, 1);
            t.ok(Math.abs(scan[s.cand].weighted - Math.min(...ex.map(e => e.w))) < 1e-12, 'scan winner is the exhaustive best');
        }
        if (s.view === 'depth') {
            const want = m.DEPTHS.map(d => m.accuracy(m.grow(pts, { maxDepth: d }), data.val));
            t.ok(s.depthRows.every((r, j) => Math.abs(r.val - want[j]) < 1e-12), 'depth curve');
            const bestV = Math.max(...want);
            t.ok(s.bestD === m.DEPTHS[want.indexOf(bestV)], 'best depth is the first peak');
            t.ok(s.explanation.includes(`depth ${s.bestD} (${pctOf(bestV)})`), 'best depth quoted');
        }
        if (s.accs) t.ok(Math.abs(s.accs.train - m.accuracy(s.tree, s.data.train)) < 1e-12 && Math.abs(s.accs.val - m.accuracy(s.tree, s.data.val)) < 1e-12, 'step accuracies');
        if (s.xor && s.view === 'scan') {
            const c = s.scan[s.cand];
            const minority = (cs) => Math.min(...cs) / cs.reduce((a, b) => a + b, 0);
            t.ok(minority(c.left) >= 0.15 && minority(c.right) >= 0.15, () => `seed ${seed}: the centre split leaves two mixed halves (${c.left} / ${c.right})`);
            t.ok(s.explanation.includes(`${c.left.join(' and ')} on the left, ${c.right.join(' and ')} on the right`), 'centre counts quoted');
            t.ok(c.weighted >= s.scan[s.bestJ].weighted, 'the scan pick scores no worse than the centre');
            t.ok(Math.abs(c.t) < 0.15, 'centre threshold is near 0');
        }
        if (s.brute) t.ok(s.explanation.includes(`${Math.round((s.accs.val - steps[i - 1].accs.val) * 100)} points better`) && s.accs.val > steps[i - 1].accs.val, 'brute-force gap quoted');
    });
    t.ok(asked.yes === asked.no && asked.yes >= 1, `seed ${seed}: balanced prompts (${asked.yes}/${asked.no})`);
}
const b = balance(prompts, {
    'yes on the first half of a tour': (p) => { const x = info.find(v => v.p === p); return x.n < 2 ? 0 : 1; },
    'yes on x₁, no on x₂': (p) => (info.find(v => v.p === p).feat === 'x' ? 0 : 1),
    'yes when one side is pure': (p) => (info.find(v => v.p === p).leftPure ? 0 : 1),
    'yes in the first third of the scan': (p) => { const x = info.find(v => v.p === p); return x.cand < x.scanLen / 3 ? 0 : 1; },
});
console.log('prompts:', b.text);
for (const [name, rate] of b.text.split('; ').slice(1).map(s => s.split(/ (?=[\d.]+%$)/))) if (rate) t.ok(Math.abs(parseFloat(rate) - 50) <= 10, `${name} within ten points of chance (${rate})`);
t.ok(b.best <= 55 && b.bestLabel <= 55, 'fixed-button balance');
console.log(`${tours} tours, ${nodesChecked} tree nodes checked against exhaustive search`);
t.done();
