import { slicePage, harness, clean, rateReport, loadRag } from './_slice.mjs'; import { truth, near, sweepSteps, checkQuiz } from './_truth.mjs';
const root = process.argv[2], { ok, done } = harness('reranking'); const REL = 'app/rag-and-vector-search/reranking/page.js';
const P = await slicePage(root, REL, { name: 'rerank', icons: ['Columns2', 'ListFilter', 'ArrowDownWideNarrow', 'BarChart3', 'SearchX', 'ListChecks'],
  imports: [['{ searchRuns, recallAt, reciprocalRank, ndcgAt }', 'lib/ml/retrieval.js'], ['{ rankedChoices }', 'lib/ml/predictChoices.js']],
  exports: ['prepare', 'generateSteps', 'predictFor', 'formulaFor', 'ACTS', 'rerankTop', 'ordinal', 'DEPTHS', 'TOUR_Q', 'HARM_Q', 'N_DOCS'] });
const rag = await loadRag(root), t = truth(root, rag), prep = P.prepare(rag);
ok(rag.docs.length === P.N_DOCS, '202 pages');
rag.rerank.forEach((l, i) => { ok(l.length === 30, '30 candidates'); const top = new Set(t.semantic[i].slice(0, 30)); l.forEach(r => { ok(top.has(r.doc), 'candidate in cosine top 30'); ok(near(r.bi, t.semanticS[i].find(x => x.id === r.doc).score, 0.004), 'bi close to int8 cosine'); }); ok(l.every((r, j) => !j || l[j - 1].bi >= r.bi), 'cosine order'); });
for (const row of prep.sweep) { const L = rag.rerank.map(l => { const a = l.slice(0, row.depth).map(r => ({ ...r })); a.sort((x, y) => y.cross - x.cross || x.doc - y.doc); return [...a, ...l.slice(row.depth)].map(r => r.doc); });
  ok(near(row.recall, t.mean(L.map((l, i) => t.M.recall(l, t.grades[i], 5)))) && near(row.mrr, t.mean(L.map((l, i) => t.M.rr(l, t.grades[i])))) && near(row.ndcg, t.mean(L.map((l, i) => t.M.ndcg(l, t.grades[i], 5)))), `sweep ${row.depth}`); L.forEach((l, i) => ok(new Set(l).size === 30, 'permutation')); }
ok(near(prep.sweep.find(r => r.depth === 5).recall, prep.before.recall), 'depth 5 leaves recall@5 unchanged (quiz)'); ok(near(prep.sweep[0].ndcg, prep.before.ndcg), 'depth 1 changes nothing');
const d = t.grades.map((g, i) => t.M.ndcg(t.reranked[i], g, 5) - t.M.ndcg(rag.rerank[i].map(r => r.doc), g, 5)); ok(prep.better === d.filter(x => x > 1e-9).length && prep.worse === d.filter(x => x < -1e-9).length, 'better/worse'); ok(prep.better === 6 && prep.worse === 8, `fallbacks 6/8: ${prep.better}/${prep.worse}`);
ok(prep.before.ndcg.toFixed(3) === '0.695' && prep.after.ndcg.toFixed(3) === '0.704', 'fallback nDCG');
let out = 0, rel = 0; t.grades.forEach((g, i) => Object.keys(g).forEach(x => { rel++; if (t.semantic[i].indexOf(+x) >= 30) out++; })); ok(out === prep.outside.length && out === 5 && rel === prep.relevant, `outside ${out}, relevant ${rel}`); console.log('   relevant total', rel);
const tops = t.rerankedS.map((l, i) => [l[0].cross, l[0].doc in t.grades[i]]); ok(prep.confident[0] === tops.filter(x => x[0] >= 0 && x[1]).length && prep.confident[1] === tops.filter(x => x[0] >= 0).length && prep.unsure[0] === tops.filter(x => x[0] < 0 && x[1]).length, 'confidence split'); console.log('   confidence', prep.confident, prep.unsure);
const list = rag.rerank[P.TOUR_Q]; ok(list.filter(r => r.cross > 0).length === 1 && list.find(r => r.cross > 0).doc in t.grades[P.TOUR_Q], 'only positive score is the answer');
ok(list.slice(11).every(r => list.filter(x => x.cross > r.cross).length >= 9), 'the rest stay out of the top 9'); const lim = Math.ceil(Math.max(...list.slice(11).map(r => r.cross)) * 10) / 10; ok(list.slice(11).every(r => r.cross <= lim), 'limit holds');
const h = t.reranked[P.HARM_Q], hf = h.findIndex(x => x in t.grades[P.HARM_Q]); console.log('   harm top:', h.slice(0, hf).map(x => t.title(x) + (/thread/i.test(rag.docs[x].text) ? '*' : '')).join(' | '));
const steps = P.generateSteps(rag, prep), prompts = sweepSteps(P, steps, P.formulaFor, ok, clean); ok(prompts.length === 4, `${prompts.length} prompts`);
prompts.forEach(p => { const c = list[p.step.next - 1]; const order = list.slice(0, p.step.next).map(r => r.cross).sort((a, b) => b - a); const r = order.indexOf(c.cross) + 1; ok(p.options[p.correct] === P.ordinal(r), 'landing rank'); ok(p.next.explanation.includes(`goes in at ${P.ordinal(r)}`), 'next step agrees'); ok(p.options.every(o => parseInt(o) >= 1 && parseInt(o) <= p.step.next), 'options possible: ' + p.options); });
rateReport('insertion prompts', prompts, { smallest: () => 0, largest: p => p.options.length - 1, 'keeps its cosine rank': p => p.options.indexOf(P.ordinal(p.step.next)), 'one place up': p => p.options.indexOf(P.ordinal(p.step.next - 1)) });
ok(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '30th'].every(o => P.ordinal(parseInt(o)) === o), 'ordinals');
checkQuiz(root, REL, ok, clean); if (process.argv[3]) console.log(steps.map((s, i) => `${i + 1}. ${s.explanation}`).join('\n'));
done(`${prompts.length} prompts, ${steps.length} steps`);
