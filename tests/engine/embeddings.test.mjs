// The embedding data: analogies, word order, and retrieval quality.
//   node embeddings.test.mjs <repoRoot>
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const root = process.argv[2];
const E = await import(pathToFileURL(`${root}/lib/ml/embeddings.js`).href);
let checks = 0, failures = 0;
const ok = (c, m) => { checks++; if (!c) { failures++; console.log('FAIL', m); } };
const bin = (p) => { const b = readFileSync(p); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const dir = `${root}/public/data/ml`;
const wv = E.buildWordVectors(JSON.parse(readFileSync(`${dir}/glove.json`, 'utf8')), bin(`${dir}/glove.bin`));
for (const [a, b, c, want] of [['man', 'king', 'woman', 'queen'], ['france', 'paris', 'germany', 'berlin'], ['france', 'paris', 'japan', 'tokyo'], ['walk', 'walked', 'swim', 'swam'], ['big', 'bigger', 'small', 'smaller']]) {
    const r = wv.analogy(a, b, c, 3);
    console.log(`${b} − ${a} + ${c} →`, r.results.map(x => `${x.word} ${x.sim.toFixed(2)}`).join(', '));
    ok(r.results.slice(0, 2).some(x => x.word === want), `analogy ${b} − ${a} + ${c} = ${want}`);
}
console.log('nearest cat:', wv.nearest(wv.vector('cat'), 6, new Set(['cat'])).map(x => x.word).join(' '));
const s1 = wv.embedText('the dog bit the man').vector, s2 = wv.embedText('the man bit the dog').vector;
ok(s1.every((x, i) => Math.abs(x - s2[i]) < 1e-12), 'averaged word vectors ignore word order exactly');
const rag = E.buildRagData(JSON.parse(readFileSync(`${dir}/rag-corpus.json`, 'utf8')), JSON.parse(readFileSync(`${dir}/rag-minilm.json`, 'utf8')), bin(`${dir}/rag-minilm.bin`));
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
ok(rag.docVectors.length === rag.docs.length, 'one vector per document');
ok(rag.docVectors.every(v => Math.abs(dot(v, v) - 1) < 1e-9), 'document vectors unit length');
const sv = rag.sentenceVectors, ds = rag.demoSentences;
for (let i = 0; i < ds.length; i += 2) console.log(`  MiniLM cos ${dot(sv[i], sv[i + 1]).toFixed(3)}  ${ds[i]} | ${ds[i + 1]}`);
ok(dot(sv[0], sv[1]) < 0.999, 'MiniLM separates word order (dog bit man vs man bit dog)');
let mrr = 0, hits = 0, glMrr = 0;
const glDocs = rag.docs.map(d => wv.embedText(d.text, { weighting: 'sif' }).vector);
const cos = (a, b) => { const d = Math.sqrt(dot(a, a) * dot(b, b)); return d ? dot(a, b) / d : 0; };
rag.queries.forEach((q, qi) => {
    const rank = (scores) => scores.map((s, id) => ({ id, s })).sort((a, b) => b.s - a.s).findIndex(r => rag.relevant?.[0] || q.relevant[rag.docs[r.id].route]);
    const mini = rank(rag.docVectors.map(v => dot(v, rag.queryVectors[qi])));
    const qv = wv.embedText(q.text, { weighting: 'sif' }).vector;
    const glove = rank(glDocs.map(v => cos(v, qv)));
    mrr += 1 / (mini + 1); glMrr += 1 / (glove + 1); hits += mini < 5 ? 1 : 0;
    ok(rag.rerank[qi].length === 30, 'rerank has 30 candidates');
});
console.log(`MiniLM MRR ${(mrr / rag.queries.length).toFixed(3)}, hit@5 ${hits}/${rag.queries.length}; averaged GloVe (SIF) MRR ${(glMrr / rag.queries.length).toFixed(3)}`);
ok(mrr / rag.queries.length > 0.6, 'MiniLM retrieval is good on the labelled queries');
console.log(`${checks} checks, ${failures} failures`);
process.exit(failures ? 1 : 0);
