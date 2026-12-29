// Similarity Metrics page: node similarity-metrics.test.mjs <repo root>
// Ground truth: this file's own float64 cosine / dot / distance and sorts;
// the brief's property — once vectors are normalised, cosine, dot and
// Euclidean rank identically — on thousands of random vector sets and on
// all 28 real queries; every contest re-judged independently.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { slicePage, loadVectors, loadRag, harness, clean, rateReport } from './_slice.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = process.argv[2] ?? process.cwd();
const H = harness('similarity-metrics');
const { ok } = H;
const wv = await loadVectors(root);
const rag = await loadRag(root);
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);
const src = fs.readFileSync(path.join(root, 'app/rag-and-vector-search/similarity-metrics/page.js'), 'utf8');
const P = await slicePage(root, 'app/rag-and-vector-search/similarity-metrics/page.js', {
    name: 'similarity-metrics',
    imports: [['{ createRng }', 'lib/random.js']],
    icons: ['Compass', 'MousePointer2', 'Ruler', 'Trophy', 'Maximize2', 'CircleDot', 'Database', 'Scale', 'ListChecks', 'RotateCcw'],
    exports: ['makeConfigs', 'CONFIGS', 'PLAN', 'CONFIG_SEED', 'scoresOf', 'rankOf', 'winnerOf', 'rankDocs', 'prepare', 'generateSteps', 'predictFor', 'formulaFor', 'LENGTH_DEMO', 'INTRO', 'STRETCH', 'REAL_QUERY', 'ACTS', 'LABELS'],
    // MATH_COLORS is imported from Plane2D in the page; stub the colours the slice reads.
    prelude: '',
}).catch(async (e) => { throw e; });

// ── independent helpers ──
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const nrm = (a) => Math.sqrt(dot(a, a));
const cos = (a, b) => dot(a, b) / (nrm(a) * nrm(b));
const dist = (a, b) => Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0));
const ang = (a, b) => Math.acos(Math.max(-1, Math.min(1, cos(a, b)))) * 180 / Math.PI;
const order = (vals, asc) => vals.map((v, i) => [v, i]).sort((x, y) => (asc ? x[0] - y[0] : y[0] - x[0]) || x[1] - y[1]).map(x => x[1]);
const best = (q, docs, m) => order(docs.map(d => (m === 'cos' ? cos(q, d) : m === 'dot' ? dot(q, d) : dist(q, d))), m === 'l2')[0];

// ── exports ──
const exportLines = src.split('\n').filter(l => /^export /.test(l));
ok(exportLines.length === 1 && /^export default function SimilarityMetricsPage/.test(exportLines[0]), 'page.js exports only its default component');

// ── contests ──
const C = P.CONFIGS;
ok(C.length === P.PLAN.length && C.length === 9, 'nine contests');
ok(JSON.stringify(P.makeConfigs(P.CONFIG_SEED)) === JSON.stringify(C), 'contests are deterministic');
const prompts = [];
C.forEach((c, i) => {
    const [metric, label] = P.PLAN[i];
    ok(c.metric === metric && c.answer === label, `contest ${i} follows the plan`);
    const w = { cos: best(c.q, c.docs, 'cos'), dot: best(c.q, c.docs, 'dot'), l2: best(c.q, c.docs, 'l2') };
    ok(new Set(Object.values(w)).size === 3, `contest ${i}: three different winners`);
    ok(w[metric] === label, `contest ${i}: the asked winner sits at its label`);
    ok([c.q, ...c.docs].every(v => v.every(x => Number.isInteger(x * 2) && x >= -1 && x <= 4.5)), `contest ${i}: half-unit grid inside the plane`);
    ok(c.docs.every(d => nrm(d) >= 1), `contest ${i}: no near-zero vectors`);
    const angles = c.docs.map(d => ang(c.q, d)).sort((a, b) => a - b);
    const dots = c.docs.map(d => dot(c.q, d)).sort((a, b) => b - a);
    const ds = c.docs.map(d => dist(c.q, d)).sort((a, b) => a - b);
    ok(angles[1] - angles[0] >= 10 && dots[0] > 0 && dots[0] - dots[1] >= 0.15 * dots[0] && ds[1] >= 1.2 * ds[0], `contest ${i}: clear margins`);
    const longest = order(c.docs.map(nrm), false)[0];
    if (metric !== 'dot') ok(longest !== w[metric], `contest ${i}: the longest vector is not the answer`);
    prompts.push({ c, i, w, longest, metric, label });
});

// ── steps and prompts ──
const prep = P.prepare(wv, rag);
const steps = P.generateSteps(rag, prep);
console.log(`   ${steps.length} steps, acts ${[...new Set(steps.map(s => s.act))].join(',')}`);
ok(new Set(steps.map(s => s.act)).size === P.ACTS.length, 'every act has a step');
steps.forEach((s, i) => {
    ok(clean(s.explanation), () => `step ${i} explanation clean: ${s.explanation}`);
    const f = P.formulaFor(s, rag, prep);
    ok(clean(f), () => `step ${i} formula clean: ${f}`);
    ok(!/\\cdot-/.test(f), () => `step ${i} formula: negative factors in parentheses: ${f}`);
});
const contestSteps = steps.filter(s => s.kind === 'contest');
ok(contestSteps.length === 18, 'two steps per contest');
const pr = [];
contestSteps.forEach((s, k) => {
    if (s.reveal) return;
    const idx = steps.indexOf(s);
    const p = P.predictFor(s, steps[idx + 1]);
    const t = prompts[s.round];
    ok(p && p.correct === t.w[t.metric], `round ${s.round}: prompt answer is the winner`);
    ok(steps[idx + 1].reveal && steps[idx + 1].round === s.round, `round ${s.round}: next step reveals it`);
    ok(steps[idx + 1].explanation.startsWith(`${P.LABELS[t.w[t.metric]]} wins.`), `round ${s.round}: reveal names the winner`);
    ok(!s.explanation.includes(' wins') && !/\d\.\d/.test(s.explanation), `round ${s.round}: ask step has no numbers or winner`);
    const f = P.formulaFor(s, rag, prep);
    ok(!/= -?\d+\.\d+$/.test(f), `round ${s.round}: ask formula has no result`);
    ok(p && new Set(p.options).size === 4 && p.options.every(clean) && clean(p.question) && clean(p.because), `round ${s.round}: prompt strings`);
    pr.push({ ...p, t });
});
steps.forEach((s, i) => { if (s.kind !== 'contest' || s.reveal) ok(P.predictFor(s, steps[i + 1]) === null, `no prompt on step ${i}`); });
const r = rateReport('similarity-metrics prompts', pr, {
    'smallest angle, whatever is asked': (p) => p.t.w.cos,
    'largest dot product, whatever is asked': (p) => p.t.w.dot,
    'nearest tip, whatever is asked': (p) => p.t.w.l2,
    'longest vector': (p) => p.t.longest,
    'the label that won last round': (p) => (p.t.i === 0 ? -1 : pr[p.t.i - 1].correct),
    'the right rule for the metric asked (the reasoning)': (p) => p.t.w[p.t.metric],
});
ok(r.best - r.chance <= 0.1, 'best fixed button within 10 points of chance');
for (const [name, f] of [['angle', p => p.t.w.cos], ['dot', p => p.t.w.dot], ['tip', p => p.t.w.l2], ['longest', p => p.t.longest]]) {
    const rate = pr.filter(p => f(p) === p.correct).length / pr.length;
    ok(rate - 0.25 <= 0.1, `metric-blind strategy "${name}" within 10 points of chance (${(rate * 100).toFixed(1)}%)`);
}
for (const m of ['cos', 'dot', 'l2']) {
    const labels = pr.filter(p => p.t.metric === m).map(p => p.correct);
    ok(new Set(labels).size === labels.length, `metric ${m}: answers use different labels`);
}

// ── intro numbers ──
const { q, d } = P.INTRO;
ok(steps[0].explanation.includes(cos(q, d).toFixed(3)) && steps[1].explanation.includes(`= ${dot(q, d)}`) && steps[2].explanation.includes(dist(q, d).toFixed(3)), 'intro numbers');

// ── length demo ──
const LD = P.LENGTH_DEMO;
const st = LD.docs.map((v, i) => (i === 3 ? v.map(x => x * P.STRETCH) : v));
ok(best(LD.q, LD.docs, 'dot') !== 3 && best(LD.q, st, 'dot') === 3, 'stretching D makes it win the dot product');
ok(best(LD.q, LD.docs, 'cos') === best(LD.q, st, 'cos') && best(LD.q, st, 'cos') !== 3, 'cosine winner unchanged by the stretch');
ok(Math.abs(cos(LD.q, LD.docs[3]) - cos(LD.q, st[3])) < 1e-12, "D's cosine unchanged");
const angs = LD.docs.map(v => ang(LD.q, v)).sort((a, b) => a - b);
ok(angs.every((a, i) => i === 0 || a - angs[i - 1] > 1), 'no tied angles in the length demo');
const lenStep = steps.filter(s => s.kind === 'length')[1];
ok(lenStep.explanation.includes('and wins') && lenStep.explanation.includes(dot(LD.q, st[3]).toFixed(2)), 'length step quotes the stretched dot product');

// ── the property: normalised vectors rank identically ──
const U = st.map(v => v.map(x => x / nrm(v))), uq = LD.q.map(x => x / nrm(LD.q));
const ranks = ['cos', 'dot', 'l2'].map(m => order(U.map(v => (m === 'cos' ? cos(uq, v) : m === 'dot' ? dot(uq, v) : dist(uq, v))), m === 'l2').join());
ok(ranks[0] === ranks[1] && ranks[1] === ranks[2], 'normalised demo: three rankings agree');
ok(steps.find(s => s.kind === 'normal').explanation.includes(order(U.map(v => cos(uq, v)), false).map(i => P.LABELS[i]).join(' > ')) && !steps.find(s => s.kind === 'normal').explanation.includes('disagree'), 'normalise step quotes the shared ranking');
const rng = createRng(31337);
let agree = 0, sets = 0;
for (let t = 0; t < 3000; t++) {
    const dim = 2 + (t % 30);
    const raw = Array.from({ length: 12 }, () => Array.from({ length: dim }, () => rng.normal()));
    const qq = Array.from({ length: dim }, () => rng.normal());
    const un = raw.map(v => v.map(x => x / nrm(v))), qn = qq.map(x => x / nrm(qq));
    const [a, b, c] = ['cos', 'dot', 'l2'].map(m => P.rankDocs(un, qn, m).map(x => x.id).join());
    sets++;
    if (a === b && b === c) agree++;
    // and the page's ranking matches an independent sort
    ok(a === order(un.map(v => cos(qn, v)), false).join(), 'rankDocs(cos) matches an independent sort');
}
ok(agree === sets, `normalised random sets: all three rankings identical in ${agree}/${sets}`);
console.log(`   property: normalised random sets (2–31 dims, 12 vectors) ranked identically by all three metrics in ${agree}/${sets}`);
let rawDisagree = 0;
for (let t = 0; t < 1000; t++) {
    const raw = Array.from({ length: 12 }, () => Array.from({ length: 8 }, () => rng.normal() * (0.2 + 3 * rng.next())));
    const qq = Array.from({ length: 8 }, () => rng.normal());
    const [a, b, c] = ['cos', 'dot', 'l2'].map(m => P.rankDocs(raw, qq, m).map(x => x.id).join());
    if (!(a === b && b === c)) rawDisagree++;
}
console.log(`   un-normalised random sets with mixed lengths: rankings disagree in ${rawDisagree}/1000`);
ok(rawDisagree > 900, 'un-normalised mixed-length sets usually disagree');

// ── real data, recomputed ──
const isRel = (qi, id) => (rag.queries[qi].relevant[rag.docs[id].route] ?? 0) > 0;
let identical = 0, err = 0;
rag.queryVectors.forEach(qv => {
    const [a, b, c] = ['cos', 'dot', 'l2'].map(m => order(rag.docVectors.map(v => (m === 'cos' ? cos(qv, v) : m === 'dot' ? dot(qv, v) : dist(qv, v))), m === 'l2').join());
    if (a === b && b === c) identical++;
    rag.docVectors.forEach(v => { err = Math.max(err, Math.abs(dist(qv, v) ** 2 - (2 - 2 * dot(qv, v)))); });
});
ok(prep.identical === identical && identical === 28, `MiniLM: identical rankings ${identical}/28`);
ok(Math.abs(prep.identityErr - err) < 1e-15 && err < 1e-12, 'identity error');
const lens = [...rag.docVectors, ...rag.queryVectors].map(nrm);
ok(Math.abs(prep.minLen - Math.min(...lens)) < 1e-15 && Math.abs(prep.maxLen - Math.max(...lens)) < 1e-15 && prep.minLen.toFixed(4) === '1.0000' && prep.maxLen.toFixed(4) === '1.0000', 'MiniLM lengths all 1.0000');
const myAvg = (t) => { const v = new Array(100).fill(0); let n = 0; for (const w of t.toLowerCase().match(/[a-z]+(?:'[a-z]+)?/g) ?? []) { const r = wv.vector(w); if (!r) continue; for (let j = 0; j < 100; j++) v[j] += r[j]; n++; } return v.map(x => x / n); };
const A = rag.docs.map(dd => myAvg(dd.text));
const AL = A.map(nrm);
ok(Math.abs(prep.avgMin - Math.min(...AL)) < 1e-9 && Math.abs(prep.avgMax - Math.max(...AL)) < 1e-9, 'averaged GloVe length range');
const firsts = new Map(); let differs = 0;
const rel5 = { cos: 0, dot: 0, l2: 0 };
rag.queries.forEach((qq, qi) => {
    const qv = myAvg(qq.text);
    const o = Object.fromEntries(['cos', 'dot', 'l2'].map(m => [m, order(A.map(v => (m === 'cos' ? cos(qv, v) : m === 'dot' ? dot(qv, v) : dist(qv, v))), m === 'l2')]));
    firsts.set(o.dot[0], (firsts.get(o.dot[0]) ?? 0) + 1);
    if (o.dot[0] !== o.cos[0]) differs++;
    for (const m of ['cos', 'dot', 'l2']) if (o[m].slice(0, 5).some(id => isRel(qi, id))) rel5[m]++;
    if (qi === P.REAL_QUERY) for (const m of ['cos', 'dot', 'l2']) ok(JSON.stringify(o[m].slice(0, 5)) === JSON.stringify(prep.unequalTop[m].map(x => x.id)), `unequal top 5 by ${m}`);
});
const [hog, hogCount] = [...firsts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
ok(prep.hogId === hog && prep.hogCount === hogCount, `dot product's most frequent first page (${rag.docs[hog].title} ×${hogCount})`);
ok(hog === prep.longestId && hog === order(AL, false)[0], 'that page is the longest vector');
ok(prep.dotDiffers === differs, 'dot vs cosine first-result differences');
ok(JSON.stringify(prep.relevantTop5) === JSON.stringify(rel5), `relevant in top 5: ${JSON.stringify(rel5)}`);
console.log(`   averaged GloVe: lengths ${Math.min(...AL).toFixed(2)}–${Math.max(...AL).toFixed(2)}; dot first ≠ cos first ${differs}/28; ${rag.docs[hog].title} first ${hogCount}/28; relevant in top 5 ${JSON.stringify(rel5)}`);
for (const m of ['cos', 'dot', 'l2']) {
    const o = order(rag.docVectors.map(v => (m === 'cos' ? cos(rag.queryVectors[P.REAL_QUERY], v) : m === 'dot' ? dot(rag.queryVectors[P.REAL_QUERY], v) : dist(rag.queryVectors[P.REAL_QUERY], v))), m === 'l2');
    ok(JSON.stringify(o.slice(0, 5)) === JSON.stringify(prep.realTop[m].map(x => x.id)), `MiniLM top 5 by ${m}`);
}
const ue = steps.find(s => s.kind === 'unequal');
ok(ue.explanation.includes(rag.docs[prep.unequalTop.dot[0].id].title) && ue.explanation.includes(rag.docs[prep.unequalTop.cos[0].id].title), 'unequal step names both first pages');
const ut = steps.find(s => s.kind === 'unequalTally');
ok(ut.explanation.includes(`${differs} times`) && ut.explanation.includes(`first for ${hogCount}`), 'unequal tally quoted');

// ── misconception and quiz ──
const fallbacks = [...src.matchAll(/prep \? prep\.([a-zA-Z.0-9]+) : (\d+)/g)];
ok(fallbacks.length === 4, `four misconception numbers (${fallbacks.length})`);
for (const [, key, val] of fallbacks) ok(String(key.split('.').reduce((o, k) => o[k], prep)) === val, `misconception ${key} = ${val}`);
const quizSrc = src.slice(src.indexOf('const quizQuestions'), src.indexOf('const codeExample'));
const quiz = new Function(quizSrc.replace('const quizQuestions =', 'return'))();
ok(quiz.length === 3, '3 questions');
quiz.forEach((qq, i) => {
    ok(qq.options.length === 4 && new Set(qq.options).size === 4 && qq.correct >= 0 && qq.correct < 4, `quiz ${i} shape`);
    ok(![qq.question, qq.explanation, ...qq.options].some(t => /\\[a-z]+|undefined|NaN/.test(t)), `quiz ${i} plain Unicode`);
});
ok(quiz[0].options[quiz[0].correct] === (2 - 2 * 0.8).toFixed(1), 'quiz 1 answer is 2 − 2·0.8');
ok(quiz[1].question.includes(`${hogCount} of 28`), 'quiz 2 quotes the measured count');
console.log(`   quiz answers at ${quiz.map(qq => qq.correct).join(', ')}`);

// ── InCode snippet ──
const start = src.indexOf('const codeExample = `') + 'const codeExample = `'.length;
const code = src.slice(start, src.indexOf('`;', start));
const py = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dsaverse-test-')), 'sm_incode.py');
fs.writeFileSync(py, code + '\n');
const out = execFileSync('python', ['-I', py], { encoding: 'utf8' }).trim().split(/\r?\n/);
const comments = code.split('\n').filter(l => /^print/.test(l)).map(l => l.split('# ')[1].trim());
console.log(`   snippet printed: ${out.join(' | ')}`);
ok(out.length === comments.length && out.every((o, i) => o.trim() === comments[i]), 'snippet output matches its comments');
const sd = [[2.5, 1], [1.5, 2.5], [3.5, -0.5], [3, 4.5]];
ok(JSON.stringify(sd) === JSON.stringify(st), 'snippet uses the demo with D stretched');

H.done();
