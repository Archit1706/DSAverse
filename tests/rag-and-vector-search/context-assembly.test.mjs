import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { slicePage, harness, clean, rateReport, loadRag } from './_slice.mjs'; import { truth, near, sweepSteps, checkQuiz } from './_truth.mjs';
const root = process.argv[2], { ok, done } = harness('context-assembly'); const REL = 'app/rag-and-vector-search/context-assembly/page.js'; const here = path.dirname(fileURLToPath(import.meta.url));
const P = await slicePage(root, REL, { name: 'ctxasm', icons: ['Wallet', 'Copy', 'PackageOpen', 'ArrowLeftRight', 'BarChart3', 'ListChecks'],
  imports: [['{ searchRuns, packPassages }', 'lib/ml/retrieval.js'], ['{ DOC_TOKENS, QUERY_TOKENS, LABEL_TOKENS }', 'lib/ml/ragTokens.js'], ['{ rankedChoices }', 'lib/ml/predictChoices.js']],
  exports: ['prepare', 'generateSteps', 'predictFor', 'formulaFor', 'ACTS', 'pack', 'edgeOrder', 'DOC_TOKENS', 'QUERY_TOKENS', 'LABEL_TOKENS', 'INSTRUCTION', 'INSTRUCTION_TOKENS', 'TOUR_Q', 'BUDGET', 'POOL'] });
const rag = await loadRag(root), t = truth(root, rag), fx = JSON.parse(fs.readFileSync(path.join(here, 'fixtures/doc_tokens.json')));
ok(P.DOC_TOKENS.join() === fx.docs.join() && P.QUERY_TOKENS.join() === fx.queries.join(), 'token counts match the tokenizer'); ok(fx.bits[P.INSTRUCTION] === P.INSTRUCTION_TOKENS && fx.bits['[12]'] === P.LABEL_TOKENS && fx.bits['[1]'] === 3, 'instruction and label tokens');
const cos = (a, b) => rag.docVectors[a].reduce((s, x, j) => s + x * rag.docVectors[b][j], 0);
// independent packer: recompute from the definition at every candidate
const mine = (ids, B, th) => { const kept = []; for (const d of ids) { const used = kept.reduce((s, k) => s + fx.docs[k] + 3, 0); if (kept.some(k => cos(k, d) >= th) || used + fx.docs[d] + 3 > B) continue; kept.push(d); } return kept; };
for (let q = 0; q < 28; q++) for (const B of [40, 90, 160, 200, 350, 600]) for (const th of [2, 0.75, 0.7, 0.6, 0.5, 0.4]) { const r = P.pack(t.hybrid[q].slice(0, 20), rag.docVectors, B, th), m = mine(t.hybrid[q].slice(0, 20), B, th); ok(r.kept.join() === m.join(), `pack q${q} B${B} t${th}`); ok(r.used === m.reduce((s, d) => s + fx.docs[d] + 3, 0) && r.used <= B && r.left === B - r.used, 'used'); }
const prep = P.prepare(rag);
const meas = (B, th) => { const R = t.grades.map((g, q) => { const k = mine(t.hybrid[q].slice(0, 20), B, th), h = k.filter(d => d in g), c = l => l.reduce((s, d) => s + fx.docs[d] + 3, 0); return [h.length / Object.keys(g).length, k.length ? c(h) / c(k) : 0, k.length]; }); return [0, 1, 2].map(i => t.mean(R.map(r => r[i]))); };
prep.budgets.forEach(b => { const m = meas(b.budget, 0.7); ok(near(m[0], b.recall) && near(m[1], b.share) && near(m[2], b.count), `budget ${b.budget}`); }); prep.thresholds.forEach(b => { const m = meas(200, b.threshold); ok(near(m[0], b.recall) && near(m[1], b.share), `threshold ${b.threshold}`); });
const b = (x) => prep.budgets.find(r => r.budget === x); ok(b(200).recall.toFixed(3) === '0.667' && b(600).recall.toFixed(3) === '0.880' && b(200).share.toFixed(3) === '0.230' && b(600).share.toFixed(3) === '0.112', 'quiz 3 and misconception numbers');
for (let n = 1; n <= 12; n++) { const o = P.edgeOrder(Array.from({ length: n }, (_, i) => i + 1)); ok(o[0] === 1 && (n < 2 || o[n - 1] === 2) && new Set(o).size === n, 'edge order ' + o); const depth = o.map((r, i) => [r, Math.min(i, n - 1 - i)]).sort((x, y) => x[0] - y[0]).map(x => x[1]); ok(depth.every((d, i) => !i || d >= depth[i - 1]), 'weaker pages sit deeper'); }
ok(P.edgeOrder([1, 2, 3, 4, 5, 6]).join() === '1,3,5,6,4,2', '1 3 5 6 4 2');
const steps = P.generateSteps(rag, prep), prompts = sweepSteps(P, steps, P.formulaFor, ok, clean); console.log('   actions:', prep.tour.log.map((e, i) => `${i + 1} ${t.title(e.id)} ${e.cost} ${e.action} ${e.left}`).join(' | '));
ok(prompts.length === 4, prompts.length + ' prompts');
prompts.forEach(p => { const upto = t.hybrid[P.TOUR_Q].slice(0, p.step.done + 1), used = mine(upto, P.BUDGET, 0.7).reduce((s, d) => s + fx.docs[d] + 3, 0); ok(p.options[p.correct] === String(P.BUDGET - used), `left after: ${p.options} / ${P.BUDGET - used}`); ok(p.next.left === P.BUDGET - used, 'next step agrees'); ok(p.options.every(o => +o >= 0), 'no negative tokens: ' + p.options); });
rateReport('packing prompts', prompts, { smallest: () => 0, largest: p => 3, 'nothing spent': p => p.options.indexOf(String(p.step.left)), 'forget the label': p => p.options.indexOf(String(p.step.left - p.step.text)) });
checkQuiz(root, REL, ok, clean); if (process.argv[3]) console.log(steps.map((s, i) => `${i + 1}. ${s.explanation}`).join('\n'));
done(`${prompts.length} prompts, ${steps.length} steps`);
