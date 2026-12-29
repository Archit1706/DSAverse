// Embedding Arithmetic page: node embedding-arithmetic.test.mjs <repo root>
// Every analogy is re-solved by an independent brute-force ranking over all
// 8,674 words (cosine by the polarisation identity), and every number the
// page quotes in fixed text is checked against the data.
import { slicePage, loadVectors, harness, clean } from './_slice.mjs';

const root = process.argv[2] ?? process.cwd();
const { ok, done } = harness('embedding-arithmetic');
const wv = await loadVectors(root);
const P = await slicePage(root, 'app/language-models/embedding-arithmetic/page.js', {
    name: 'embedding-arithmetic',
    imports: [['{ pca }', 'lib/ml/pca.js']],
    icons: ['Compass', 'MousePointer2', 'MoveRight', 'Calculator', 'Landmark', 'SpellCheck', 'Scale', 'AlertTriangle', 'ListChecks', 'Wrench', 'CheckCircle', 'XCircle'],
    exports: ['generateSteps', 'formulaFor', 'solve', 'accuracy', 'projectOn', 'pairMap', 'combine', 'ANALOGIES', 'METHODS', 'JOBS', 'OFFSET_PAIRS'],
});

const sq = (v) => v.reduce((s, x) => s + x * x, 0);
const cosPolar = (a, b) => { const s = Array.from(a, (x, j) => x + b[j]); return (sq(s) - sq(a) - sq(b)) / (2 * Math.sqrt(sq(a) * sq(b))); };
const unit = (w) => { const v = Array.from(wv.vector(w)); const n = Math.sqrt(sq(v)); return v.map(x => x / n); };
const target = (terms) => { const t = new Array(100).fill(0); for (const [w, s] of terms) unit(w).forEach((x, j) => { t[j] += s * x; }); return t; };
const rankAll = (t, banned = new Set()) => wv.words.filter(w => !banned.has(w)).map(w => [w, cosPolar(t, unit(w))]).sort((x, y) => y[1] - x[1]);
const termsFor = ([a, b, c], m) => (m.conly ? [[c, 1]] : m.subtract ? [[b, 1], [a, -1], [c, 1]] : [[b, 1], [c, 1]]);

/* 1. solve() against brute force, all methods, all analogies plus random triples. */
ok(P.ANALOGIES.length === 37, '37 analogies');
ok(P.ANALOGIES.flat().every(w => wv.has(w)), 'every analogy word is loaded');
const truthHits = {};
for (const m of P.METHODS) {
    let hits = 0;
    for (const q of P.ANALOGIES) {
        const [a, b, c, d] = q;
        const truth = rankAll(target(termsFor(q, m)), m.exclude ? new Set([a, b, c]) : new Set());
        const got = P.solve(wv, a, b, c, m, 6);
        got.list.forEach((x, k) => {
            ok(x.word === truth[k][0] && Math.abs(x.sim - truth[k][1]) < 1e-9, () => `${m.id} ${b}-${a}+${c} rank ${k}: ${x.word} vs ${truth[k][0]}`);
            ok(x.input === [a, b, c].includes(x.word), 'input flag');
        });
        if (truth[0][0] === d) hits++;
    }
    truthHits[m.id] = hits;
    const acc = P.accuracy(wv, m);
    ok(acc.hits === hits && acc.total === 37 && acc.misses.length === 37 - hits, () => `accuracy ${m.id}: ${acc.hits} vs ${hits}`);
}
console.log('accuracy (independent):', JSON.stringify(truthHits));
ok(truthHits.full === 33 && truthHits.allow === 25 && truthHits.nosub === 19 && truthHits.conly === 10, 'page text: 33 / 25 / 19 / 10 of 37');

let seed = 7;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = () => wv.words[Math.floor(rnd() * wv.words.length)];
for (let t = 0; t < 40; t++) {
    const [a, b, c] = [pick(), pick(), pick()];
    const truth = rankAll(target([[b, 1], [a, -1], [c, 1]]), new Set([a, b, c]));
    const got = P.solve(wv, a, b, c, {}, 3);
    got.list.forEach((x, k) => ok(x.word === truth[k][0], () => `random ${b}-${a}+${c} rank ${k}`));
}

/* 2. Offsets, projections and maps. */
const offset = (a, b) => target([[b, 1], [a, -1]]);
const offsetCos = (p, q) => cosPolar(offset(...p), offset(...q));
ok(offsetCos(['man', 'woman'], ['king', 'queen']).toFixed(2) === '0.44', 'misconception: woman − man vs queen − king = 0.44');
const raw = rankAll(target([['king', 1], ['man', -1], ['woman', 1]]));
ok(raw[0][0] === 'king' && raw[0][1].toFixed(2) === '0.84', 'misconception: nearest is king (0.84)');
ok(raw[1][0] === 'queen' && raw[1][1].toFixed(2) === '0.77', 'misconception: queen at 0.77');
const g = offset('he', 'she'), gn = Math.sqrt(sq(g));
const proj = P.projectOn(wv, 'he', 'she', P.JOBS);
ok(P.JOBS.length === 23 && proj.length === 23, '23 job words, all loaded');
proj.forEach(r => ok(Math.abs(r.p - unit(r.word).reduce((s, x, j) => s + x * g[j], 0) / gn) < 1e-9, () => `projection ${r.word}`));
const sorted = [...proj].sort((x, y) => y.p - x.p);
ok(sorted[0].word === 'nurse', 'quiz: nurse leans furthest toward "she"');
ok(proj.find(r => r.word === 'secretary').p < 0, 'secretary leans male');
const anch = P.projectOn(wv, 'he', 'she', ['he', 'she']);
ok(Math.abs(anch[0].p + anch[1].p) < 1e-9, 'he and she sit symmetrically');
for (const pairs of [[['man', 'woman'], ['king', 'queen'], ['boy', 'girl'], ['prince', 'princess']], [['france', 'paris'], ['japan', 'tokyo'], ['egypt', 'cairo']]]) {
    const m = P.pairMap(wv, pairs);
    for (const c of ['x', 'y']) ok(Math.abs(m.points.reduce((s, p) => s + p[c], 0)) < 1e-9, 'map is centred');
    ok(m.arrows.length === pairs.length && m.kept > 0 && m.kept <= 1, 'map arrows and kept variance');
    m.arrows.forEach((a, k) => {
        const from = m.points[2 * k], to = m.points[2 * k + 1];
        ok(a.from[0] === from.x && a.to[1] === to.y, 'arrow endpoints');
    });
}

/* 3. The tour. */
const steps = P.generateSteps(wv);
const keysUnique = (list, key) => new Set(list.map(key)).size === list.length;
steps.forEach((s, i) => {
    ok(clean(s.explanation), () => `explanation ${i}: ${s.explanation}`);
    ok(clean(P.formulaFor(s)), () => `formula ${i}: ${P.formulaFor(s)}`);
    if (s.kind === 'ranking') {
        const [a, b, c] = s.eq;
        const truth = rankAll(target([[b, 1], [a, -1], [c, 1]]), s.excluded ? new Set([a, b, c]) : new Set());
        s.list.forEach((x, k) => ok(x.word === truth[k][0], () => `tour ranking ${b}-${a}+${c} ${k}`));
        ok(keysUnique(s.list, x => x.word), 'ranking keys unique');
    }
    if (s.kind === 'table') {
        ok(keysUnique(s.rows, r => r.c), 'table keys unique');
        s.rows.forEach((r, k) => {
            const base = s.base ?? s.bases[k];
            const truth = rankAll(target([[base[1], 1], [base[0], -1], [r.c, 1]]), new Set([base[0], base[1], r.c]));
            ok(r.got === truth[0][0] && r.ok === (truth[0][0] === r.d), () => `table ${r.c}`);
            const rank = truth.findIndex(x => x[0] === r.d) + 1;
            ok(r.rank === (rank <= 50 ? rank : null), () => `table rank ${r.c}: ${r.rank} vs ${rank}`);
        });
    }
    if (s.kind === 'offsets') s.rows.forEach(r => ok(Math.abs(r.cos - offsetCos(r.p, r.q)) < 1e-9, 'offset cos'));
    if (s.kind === 'accuracy') s.rows.forEach(r => ok(r.hits === truthHits[r.id], () => `accuracy row ${r.id}`));
    if (s.kind === 'projection') ok(keysUnique([...s.anchors, ...s.rows], r => r.word), 'projection keys unique');
    if (s.kind === 'recap') s.facts.forEach(([a, b]) => ok(clean(a) && clean(b), 'recap'));
    if (s.kind === 'map') ok(keysUnique(s.points, p => p.label), 'map labels unique');
});
const capStep = steps.find(s => s.kind === 'table' && s.base?.[1] === 'paris');
console.log(`capitals ${capStep.rows.filter(r => r.ok).length}/${capStep.rows.length}; misses: ${capStep.rows.filter(r => !r.ok).map(r => `${r.c}→${r.got} (rank ${r.rank})`).join(', ')}`);
ok(capStep.rows.find(r => r.c === 'canada').got === 'toronto', 'quiz: canada gives toronto');
const doc = rankAll(target([['doctor', 1], ['man', -1], ['woman', 1]]), new Set(['man', 'doctor', 'woman']));
ok(doc[0][0] === 'nurse' && doc[0][1].toFixed(2) === '0.77', 'doctor − man + woman = nurse (0.77)');
console.log(`tour: ${steps.length} steps; no predict prompts by design`);

done();
