// Independent ground truth for the retrieval pages: written from the formulas, not from lib/ml/retrieval.js.
import fs from 'node:fs'; import path from 'node:path';
export function truth(root, rag) {
    const src = fs.readFileSync(path.join(root, 'lib/ml/retrieval.js'), 'utf8');
    const stop = new Set(src.slice(src.indexOf('STOP_WORDS'), src.indexOf(']);')).match(/'([a-z]+)'/g).map(s => s.slice(1, -1)));
    const st = (w) => { if (w.length <= 3) return w; if (/ies$/.test(w) && w.length > 4) return w.replace(/ies$/, 'y'); if (/sses$/.test(w)) return w.replace(/es$/, ''); if (/(ch|sh|x|z)es$/.test(w)) return w.replace(/es$/, ''); if (/s$/.test(w) && !/(ss|us|is)$/.test(w)) return w.replace(/s$/, ''); return w; };
    const tok = (t) => [...t.toLowerCase().replace(/[‘’]/g, "'").matchAll(/[a-z0-9]+(?:'[a-z]+)?/g)].map(m => m[0].replace(/'s$/, '')).filter(w => !stop.has(w)).map(st);
    const D = rag.docs.map(d => tok(d.text)), N = D.length, avg = D.reduce((s, d) => s + d.length, 0) / N;
    const df = (t) => D.filter(d => d.includes(t)).length;
    const cache = new Map(); const DF = (t) => { if (!cache.has(t)) cache.set(t, df(t)); return cache.get(t); };
    const idf = (t) => Math.log((N + 1) / (DF(t) + 0.5));       // ln(1 + (N−n+.5)/(n+.5)) simplified
    const share = (t, i, k1 = 1.2, b = 0.75) => { const f = D[i].filter(x => x === t).length; return idf(t) * f * (k1 + 1) / (f + k1 * (1 - b + b * D[i].length / avg)); };
    const bm = (q, k1, b) => D.map((_, i) => ({ id: i, score: [...new Set(tok(q))].reduce((s, t) => s + share(t, i, k1, b), 0) })).filter(r => r.score > 0).sort((x, y) => y.score - x.score || x.id - y.id);
    const cos = (q) => rag.docVectors.map((v, id) => ({ id, score: v.reduce((s, x, j) => s + x * q[j], 0) })).sort((x, y) => y.score - x.score || x.id - y.id);
    const fuse = (a, b, k = 60, depth = 30) => { const A = a.slice(0, depth), B = b.slice(0, depth); return [...new Set([...A, ...B])].map(id => ({ id, score: (A.includes(id) ? 1 / (k + A.indexOf(id) + 1) : 0) + (B.includes(id) ? 1 / (k + B.indexOf(id) + 1) : 0) })).sort((x, y) => y.score - x.score || x.id - y.id); };
    const grades = rag.queries.map(q => Object.fromEntries(Object.entries(q.relevant).map(([r, g]) => [rag.docs.findIndex(d => d.route === r), g])));
    const keyword = rag.queries.map(q => bm(q.text)), semantic = rag.queryVectors.map(cos);
    const ids = l => l.map(r => r.id);
    const hybridS = keyword.map((k, i) => fuse(ids(k), ids(semantic[i])));
    const rerankedS = rag.rerank.map(l => l.slice().sort((a, b) => b.cross - a.cross || a.doc - b.doc));
    const M = {
        recall: (l, g, k) => Object.keys(g).filter(d => l.slice(0, k).includes(+d)).length / Object.keys(g).length,
        precision: (l, g, k) => l.slice(0, k).filter(d => d in g).length / k,
        rr: (l, g) => { const r = l.findIndex(d => d in g); return r < 0 ? 0 : 1 / (r + 1); },
        ndcg: (l, g, k) => { const dc = xs => xs.reduce((s, x, i) => s + x * Math.LN2 / Math.log(i + 2), 0); return dc(l.slice(0, k).map(d => g[d] ?? 0)) / dc(Object.values(g).sort((a, b) => b - a).slice(0, k)); },
    };
    const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
    return { D, N, avg, DF, idf, share, tok, bm, cos, fuse, grades, keywordS: keyword, semanticS: semantic, hybridS, rerankedS, keyword: keyword.map(ids), semantic: semantic.map(ids), hybrid: hybridS.map(ids), reranked: rerankedS.map(l => l.map(r => r.doc)), M, mean, title: i => rag.docs[i].title };
}
export const near = (a, b, e = 1e-9) => Math.abs(a - b) <= e;
/** Checks every string a step stream shows, prompts included. Returns the prompts with their steps. */
export function sweepSteps(P, steps, formula, ok, clean) {
    const prompts = [];
    steps.forEach((s, i) => {
        ok(clean(s.explanation), `step ${i} text: ${s.explanation}`); ok(!/\\frac|\\text/.test(s.explanation), `step ${i} latex in text`);
        ok(s.actName === P.ACTS[s.act - 1].label && (i === 0 || s.act >= steps[i - 1].act), `step ${i} act order`);
        const f = formula(s); ok(typeof f === 'string' && !/undefined|NaN|null/.test(f), `formula ${i}: ${f}`);
        const p = P.predictFor(s, steps[i + 1]);
        if (p) { prompts.push({ ...p, step: s, next: steps[i + 1] });
            ok(new Set(p.options).size === p.options.length && p.options.every(clean), `options ${i}: ${p.options}`); ok(p.correct >= 0 && p.correct < p.options.length, `correct ${i}`); ok(clean(p.because) && clean(p.question), `prompt text ${i}`); }
    });
    ok(P.predictFor(steps[steps.length - 1], undefined) === null, 'last step has no prompt');
    ok(P.ACTS.every(a => steps.some(s => s.act === a.id)), 'every act has steps');
    return prompts;
}
export function checkQuiz(root, rel, ok, clean) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8'); const i = src.indexOf('const quizQuestions = ') + 22;
    const q = eval(src.slice(i, src.indexOf('\n];', i) + 2));
    ok(q.length === 3, 'three questions'); q.forEach(x => { ok(x.options.length === 4 && new Set(x.options).size === 4, 'four options'); ok(clean(x.question) && clean(x.explanation) && !/\\/.test(x.question + x.explanation), 'quiz text'); ok([0, 1, 2, 3].includes(x.correct), 'quiz answer'); });
    ok(new Set(q.map(x => x.correct)).size === 3, 'quiz answers differ in position'); return q;
}
