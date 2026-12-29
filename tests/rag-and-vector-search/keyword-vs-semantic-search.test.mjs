import { slicePage, harness, clean, rateReport, loadRag } from './_slice.mjs'; import { truth, near, sweepSteps, checkQuiz } from './_truth.mjs';
const root = process.argv[2], { ok, done } = harness('keyword-vs-semantic-search'); const REL = 'app/rag-and-vector-search/keyword-vs-semantic-search/page.js';
const P = await slicePage(root, REL, { name: 'kvs', icons: ['Blend', 'SearchX', 'Calculator', 'Scale', 'BarChart3', 'ListChecks'],
  imports: [['{ searchRuns, terms, buildBM25, bm25Search, bm25Score, rrf, recallAt, reciprocalRank, ndcgAt, DEPTH }', 'lib/ml/retrieval.js'], ['{ rankedChoices }', 'lib/ml/predictChoices.js']],
  exports: ['prepare', 'generateSteps', 'predictFor', 'formulaFor', 'ACTS', 'FUSE_ASKS', 'addRawScores', 'BM25_Q', 'termScore'] });
const rag = await loadRag(root), t = truth(root, rag), prep = P.prepare(rag), R = prep.runs;
for (let i = 0; i < 28; i++) {
  ok(R.keyword[i].join() === t.keyword[i].join(), `keyword order ${i}`); R.keywordScored[i].forEach((r, j) => ok(near(r.score, t.keywordS[i][j].score), `bm25 ${i}/${j}`));
  ok(R.semantic[i].join() === t.semantic[i].join(), `semantic order ${i}`); R.semanticScored[i].forEach((r, j) => ok(near(r.score, t.semanticS[i][j].score), `cos ${i}/${j}`));
  ok(R.hybrid[i].join() === t.hybrid[i].join(), `hybrid order ${i}`); R.fused[i].forEach((r, j) => ok(near(r.score, t.hybridS[i][j].score), `rrf ${i}/${j}`));
  ok(R.reranked[i].join() === t.reranked[i].join(), `reranked ${i}`); ok(JSON.stringify(Object.fromEntries(R.grades[i])) === JSON.stringify(t.grades[i]), `grades ${i}`);
}
for (const k of ['keyword', 'semantic', 'hybrid']) { const m = prep.metrics[k];
  ok(near(m.recall, t.mean(t[k].map((l, i) => t.M.recall(l, t.grades[i], 5)))), k + ' recall'); ok(near(m.mrr, t.mean(t[k].map((l, i) => t.M.rr(l, t.grades[i])))), k + ' mrr'); ok(near(m.ndcg, t.mean(t[k].map((l, i) => t.M.ndcg(l, t.grades[i], 5)))), k + ' ndcg'); }
const raw = t.keywordS.map((k, i) => { const A = k.slice(0, 30), B = t.semanticS[i].slice(0, 30), g = (L, d) => L.find(r => r.id === d)?.score ?? 0; return [...new Set([...A, ...B].map(r => r.id))].map(id => ({ id, s: g(A, id) + g(B, id) })).sort((a, b) => b.s - a.s || a.id - b.id).map(r => r.id); });
ok(near(prep.metrics.raw.ndcg, t.mean(raw.map((l, i) => t.M.ndcg(l, t.grades[i], 5)))), 'raw ndcg'); ok(prep.rawKeepsTop3 === raw.filter((l, i) => l.slice(0, 3).join() === t.keyword[i].slice(0, 3).join()).length && prep.rawKeepsTop3 === 19, 'raw keeps top 3 on 19');
ok(prep.maxKeyword > 21 && prep.maxKeyword < 22, 'BM25 reaches over 21 (quiz)');
const cmp = (a, b) => { const d = t.grades.map((g, i) => t.M.ndcg(t[a][i], g, 5) - t.M.ndcg(t[b][i], g, 5)); return { win: d.filter(x => x > 1e-9).length, loss: d.filter(x => x < -1e-9).length, tie: d.filter(x => Math.abs(x) <= 1e-9).length }; };
ok(JSON.stringify(prep.semVsKey) === JSON.stringify(cmp('semantic', 'keyword')), 'sem vs key'); ok(JSON.stringify(prep.hybVsSem) === JSON.stringify(cmp('hybrid', 'semantic')) && prep.hybVsSem.win === 3 && prep.hybVsSem.loss === 8, 'hyb vs sem'); ok(JSON.stringify(prep.hybVsKey) === JSON.stringify(cmp('hybrid', 'keyword')), 'hyb vs key');
ok([0.610, 0.695, 0.678].every((x, i) => prep.metrics[['keyword', 'semantic', 'hybrid'][i]].ndcg.toFixed(3) === x.toFixed(3)), 'fallback numbers in the misconception');
// claims in the text
const steps = P.generateSteps(rag, prep), txt = steps.map(s => s.explanation).join('\n');
const d13 = rag.docs[t.semantic[13].find(d => d in t.grades[13])].text.toLowerCase(); ok(!/thread|waiting|forever/.test(d13), 'answer page shares no word: ' + d13);
ok(!t.keyword[13].some(d => d in t.grades[13]), 'keyword never finds it'); ok(t.keyword[1][0] in t.grades[1] && t.tok(rag.queries[1].text).filter(w => t.D[t.keyword[1][0]].includes(w)).join() === 'cheapest', 'one shared word');
ok([10, 11].every(i => t.keyword[i][0] in t.grades[i] && t.semantic[i][0] in t.grades[i]), 'KMP and LRU found by both');
const drift = t.semantic[1].slice(0, 5).map(t.title); console.log('   q1 semantic top:', drift.join(' | '));
for (const i of [1, 8]) ok(t.M.ndcg(t.keyword[i], t.grades[i], 5) > t.M.ndcg(t.semantic[i], t.grades[i], 5), `keyword wins q${i}`);
ok(2 / 90 > 1 / 61, 'agreement beats a first place'); ok(1 / 80 * 2 > 1 / 61, 'quiz 1');
const prompts = sweepSteps(P, steps, P.formulaFor, ok, clean); const bmP = prompts.filter(p => p.step.kind === 'bm25'), fuP = prompts.filter(p => p.step.kind === 'fuse');
ok(bmP.length === 4 && fuP.length === 3, `${bmP.length}+${fuP.length} prompts`);
bmP.forEach(p => { const s = t.share('curve', p.step.ask); ok(p.options[p.correct] === s.toFixed(2), 'share ' + p.options + ' ' + s); ok(p.next.explanation.includes(`adds ${s.toFixed(2)}`), 'next step says so'); ok(p.step.idf === t.idf('curve') || near(p.step.idf, t.idf('curve')), 'idf shown'); });
fuP.forEach(p => { const qi = p.step.qi, best = p.step.items.map(x => x.id).sort((a, b) => t.hybrid[qi].indexOf(a) - t.hybrid[qi].indexOf(b))[0]; ok(p.options[p.correct] === t.title(best), 'fuse winner'); ok(p.next.explanation.startsWith(t.title(best)), 'next names winner'); p.step.items.forEach(it => ok(it.ranks[0] === t.keyword[qi].indexOf(it.id) + 1 && it.ranks[1] === t.semantic[qi].indexOf(it.id) + 1, 'ranks')); const sum = p.step.items.map(x => x.ranks[0] + x.ranks[1]); ok(sum[p.correct] === Math.min(...sum), 'smallest sum'); });
rateReport('bm25 prompts', bmP, { smallest: () => 0, largest: p => p.options.length - 1, 'the idf itself': p => p.options.indexOf(p.step.idf.toFixed(2)), 'closest to idf': p => p.options.map((o, i) => [Math.abs(o - p.step.idf), i]).sort((a, b) => a[0] - b[0])[0][1] });
const arg = (p, f) => { const v = p.step.items.map(f); return v.indexOf(Math.min(...v)); };
rateReport('fusion prompts', fuP, { 'best keyword rank': p => arg(p, x => x.ranks[0]), 'best semantic rank': p => arg(p, x => x.ranks[1]), 'best single rank': p => arg(p, x => Math.min(...x.ranks)), 'smallest worst rank': p => arg(p, x => Math.max(...x.ranks)) });
checkQuiz(root, REL, ok, clean); if (process.argv[3]) console.log(txt);
done(`${prompts.length} prompts, ${steps.length} steps`);
