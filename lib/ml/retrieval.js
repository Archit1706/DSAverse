/* Retrieval helpers shared by the RAG and Vector Search pages: keyword terms,
   BM25, rank fusion, ranking metrics and chunking. Plain JS with no
   dependencies, so the Node test suites load it unbundled. */

/* ── terms ─────────────────────────────────────────────── */

export const STOP_WORDS = new Set([
    'a', 'an', 'the', 'and', 'or', 'but', 'nor', 'of', 'to', 'in', 'on', 'at', 'by', 'for', 'with', 'from', 'as',
    'is', 'are', 'was', 'were', 'be', 'been', 'being', 'am', 'it', 'its', 'this', 'that', 'these', 'those',
    'what', 'which', 'who', 'whom', 'whose', 'how', 'when', 'where', 'why', 'do', 'does', 'did', 'done',
    'has', 'have', 'had', 'not', 'no', 'so', 'if', 'than', 'then', 'there', 'their', 'theirs', 'they', 'them',
    'he', 'she', 'his', 'her', 'hers', 'him', 'we', 'us', 'our', 'you', 'your', 'i', 'me', 'my',
    'can', 'will', 'would', 'should', 'could', 'may', 'might', 'must', 'shall',
    'into', 'onto', 'out', 'up', 'down', 'over', 'about', 'after', 'before', 'between', 'during', 'while',
    'each', 'every', 'all', 'any', 'some', 'many', 'much', 'more', 'most', 'other', 'such', 'only', 'also',
    'just', 'very', 'too', 'own', 'same', 'both', 'either', 'neither', 'yet', 'via', 'per',
]);

/** A light English plural stemmer: volumes → volume, indexes → index, queries → query. */
export function stem(word) {
    let w = word.endsWith("'s") ? word.slice(0, -2) : word;
    if (w.length <= 3) return w;
    if (w.endsWith('ies') && w.length > 4) return `${w.slice(0, -3)}y`;
    if (w.endsWith('sses')) return w.slice(0, -2);
    if (/(ch|sh|x|z)es$/.test(w)) return w.slice(0, -2);
    if (w.endsWith('s') && !/(ss|us|is)$/.test(w)) return w.slice(0, -1);
    return w;
}

/** Lower-cased word terms, stop words dropped and plurals stemmed unless turned off. */
export function terms(text, { stop = true, stem: doStem = true } = {}) {
    // Curly apostrophes count as straight ones, so "keeper’s" is one word.
    const words = text.toLowerCase().replace(/[‘’]/g, "'").match(/[a-z0-9]+(?:'[a-z]+)?/g) ?? [];
    const out = [];
    for (const raw of words) {
        const w = raw.endsWith("'s") ? raw.slice(0, -2) : raw;
        if (stop && STOP_WORDS.has(w)) continue;
        out.push(doStem ? stem(w) : w);
    }
    return out;
}

/* ── BM25 ──────────────────────────────────────────────── */

/**
 * Index documents given as arrays of terms. idf is the BM25 form with +1
 * inside the log, so it never goes negative:
 *   idf(t) = ln(1 + (N − df + 0.5) / (df + 0.5))
 */
export function buildBM25(docs, { k1 = 1.2, b = 0.75 } = {}) {
    const N = docs.length;
    const df = new Map();
    const tf = docs.map(d => {
        const m = new Map();
        for (const t of d) m.set(t, (m.get(t) ?? 0) + 1);
        for (const t of m.keys()) df.set(t, (df.get(t) ?? 0) + 1);
        return m;
    });
    const lens = docs.map(d => d.length);
    const avgdl = N ? lens.reduce((a, x) => a + x, 0) / N : 0;
    const idf = (t) => { const n = df.get(t) ?? 0; return Math.log(1 + (N - n + 0.5) / (n + 0.5)); };
    return { N, k1, b, avgdl, lens, tf, df, idf };
}

/** One document's score, with each query term's share: parts[i] = { term, tf, idf, score }. */
export function bm25Score(index, queryTerms, i) {
    const { k1, b, avgdl, lens, tf } = index;
    const norm = 1 - b + b * (avgdl ? lens[i] / avgdl : 0);
    const parts = [];
    let score = 0;
    for (const term of new Set(queryTerms)) {
        const f = tf[i].get(term) ?? 0;
        const idf = index.idf(term);
        const s = f ? idf * (f * (k1 + 1)) / (f + k1 * norm) : 0;
        parts.push({ term, tf: f, idf, score: s });
        score += s;
    }
    return { score, parts };
}

/** Every document scored, highest first; ties keep document order. */
export function bm25Search(index, queryTerms, k = index.N) {
    const all = [];
    for (let i = 0; i < index.N; i++) all.push({ id: i, score: bm25Score(index, queryTerms, i).score });
    all.sort((x, y) => y.score - x.score || x.id - y.id);
    return all.slice(0, k);
}

/* ── vectors and fusion ────────────────────────────────── */

/** Rank vectors by dot product with q (cosine, for unit vectors), highest first. */
export function rankByDot(vectors, q, k = vectors.length) {
    const all = vectors.map((v, id) => {
        let s = 0;
        for (let j = 0; j < q.length; j++) s += v[j] * q[j];
        return { id, score: s };
    });
    all.sort((x, y) => y.score - x.score || x.id - y.id);
    return all.slice(0, k);
}

/**
 * Reciprocal rank fusion of several rankings (arrays of ids, best first):
 *   RRF(d) = Σ 1 / (k + rank), rank counted from 1.
 * A document missing from a ranking gets nothing from it.
 */
export function rrf(rankings, { k = 60 } = {}) {
    const acc = new Map();
    rankings.forEach((ranking, r) => ranking.forEach((id, i) => {
        if (!acc.has(id)) acc.set(id, { id, score: 0, ranks: rankings.map(() => null) });
        const e = acc.get(id);
        e.score += 1 / (k + i + 1);
        e.ranks[r] = i + 1;
    }));
    return [...acc.values()].sort((x, y) => y.score - x.score || x.id - y.id);
}

/* ── ranking metrics ───────────────────────────────────── */

const gradeOf = (grades, id) => (grades instanceof Map ? grades.get(id) : grades[id]) ?? 0;
const relevantCount = (grades) => (grades instanceof Map ? [...grades.values()] : Object.values(grades)).filter(g => g > 0).length;

/** Share of the top k that is relevant (grade > 0). */
export function precisionAt(ranked, grades, k) {
    let hits = 0;
    for (let i = 0; i < k && i < ranked.length; i++) if (gradeOf(grades, ranked[i]) > 0) hits++;
    return hits / k;
}

/** Share of all relevant documents found in the top k. */
export function recallAt(ranked, grades, k) {
    const total = relevantCount(grades);
    if (!total) return 0;
    let hits = 0;
    for (let i = 0; i < k && i < ranked.length; i++) if (gradeOf(grades, ranked[i]) > 0) hits++;
    return hits / total;
}

/** 1 / rank of the first relevant document, or 0 if there is none. */
export function reciprocalRank(ranked, grades, k = ranked.length) {
    for (let i = 0; i < k && i < ranked.length; i++) if (gradeOf(grades, ranked[i]) > 0) return 1 / (i + 1);
    return 0;
}

/** DCG@k with linear gain: Σ grade / log₂(rank + 1). */
export function dcgAt(ranked, grades, k) {
    let s = 0;
    for (let i = 0; i < k && i < ranked.length; i++) s += gradeOf(grades, ranked[i]) / Math.log2(i + 2);
    return s;
}

/** DCG@k divided by the DCG of the ideal order of the graded documents. */
export function ndcgAt(ranked, grades, k) {
    const ideal = (grades instanceof Map ? [...grades.values()] : Object.values(grades)).filter(g => g > 0).sort((a, b) => b - a);
    let idcg = 0;
    for (let i = 0; i < k && i < ideal.length; i++) idcg += ideal[i] / Math.log2(i + 2);
    return idcg ? dcgAt(ranked, grades, k) / idcg : 0;
}

/* ── the four search runs over the site's 202 pages ────── */

/** How many results each retriever hands to fusion, and how many pages the cross-encoder scored per question. */
export const DEPTH = 30;

/**
 * Every ranking the RAG pages compare, for all 28 graded questions, from the
 * data loadRagData() returns. Rankings are arrays of page ids, best first:
 *   keyword   BM25, pages that share at least one term with the question
 *   semantic  dot product of MiniLM vectors, all pages
 *   hybrid    reciprocal rank fusion of the top 30 of each
 *   reranked  the 30 candidates in cross-encoder order
 * `grades[qi]` maps page id → 1 or 2; pages not in it are not relevant.
 */
export function searchRuns(rag) {
    const docTerms = rag.docs.map(d => terms(d.text));
    const bm25 = buildBM25(docTerms);
    const idOf = new Map(rag.docs.map((d, i) => [d.route, i]));
    const grades = rag.queries.map(q => new Map(Object.entries(q.relevant).map(([route, g]) => [idOf.get(route), g])));
    const queryTerms = rag.queries.map(q => terms(q.text));
    const keywordScored = queryTerms.map(t => bm25Search(bm25, t).filter(r => r.score > 0));
    const semanticScored = rag.queryVectors.map(q => rankByDot(rag.docVectors, q));
    const ids = (list) => list.map(r => r.id);
    const keyword = keywordScored.map(ids), semantic = semanticScored.map(ids);
    const fused = keyword.map((kw, i) => rrf([kw.slice(0, DEPTH), semantic[i].slice(0, DEPTH)]));
    const candidates = rag.rerank;
    const rerankedScored = candidates.map(list => [...list].sort((a, b) => b.cross - a.cross || a.doc - b.doc));
    return {
        docTerms, bm25, grades, queryTerms, keywordScored, semanticScored, fused, candidates, rerankedScored,
        keyword, semantic, hybrid: fused.map(ids), reranked: rerankedScored.map(l => l.map(r => r.doc)),
    };
}

/**
 * Greedy context packing, in rank order. A passage is skipped if its cosine
 * with one already kept reaches `threshold` ('near'), or if its cost exceeds
 * what is left ('big'); otherwise it is kept ('add').
 *   → { kept, used, left, log: [{ id, cost, action, left, nearest, cos }] }
 */
export function packPassages(ids, vectors, costOf, budget, threshold) {
    let left = budget;
    const kept = [], log = [];
    for (const id of ids) {
        const cost = costOf(id);
        let nearest = null, cos = -1;
        for (const k of kept) {
            let c = 0;
            for (let j = 0; j < vectors[id].length; j++) c += vectors[id][j] * vectors[k][j];
            if (c > cos) { cos = c; nearest = k; }
        }
        const action = nearest !== null && cos >= threshold ? 'near' : cost > left ? 'big' : 'add';
        if (action === 'add') { kept.push(id); left -= cost; }
        log.push({ id, cost, action, left, nearest, cos: nearest === null ? null : cos });
    }
    return { kept, log, left, used: budget - left };
}

/* ── text and chunks ───────────────────────────────────── */

/** Split on sentence-ending punctuation followed by white space. */
export function splitSentences(text) {
    return text.trim().split(/(?<=[.!?]["”’)]?)\s+/).filter(Boolean);
}

/**
 * An article as words, sentences and paragraphs, all as word ranges
 * [start, end) over one list of words. Words are split on white space and
 * keep their punctuation, so joining a range with spaces gives the text back.
 */
export function parseArticle(paragraphs) {
    const words = [], sentences = [], paras = [];
    paragraphs.forEach((p, pi) => {
        const pStart = words.length;
        splitSentences(p).forEach(s => {
            const start = words.length;
            for (const w of s.split(/\s+/).filter(Boolean)) words.push(w);
            sentences.push({ start, end: words.length, para: pi });
        });
        paras.push({ start: pStart, end: words.length });
    });
    return { words, sentences, paragraphs: paras };
}

export const rangeText = (doc, { start, end }) => doc.words.slice(start, end).join(' ');

/** Number of fixed-size chunks: 1 if the text fits, else 1 + ⌈(N − size) / (size − overlap)⌉. */
export function fixedCount(n, size, overlap) {
    if (n <= size) return 1;
    return 1 + Math.ceil((n - size) / (size - overlap));
}

/** Word ranges of `size` words that start every size − overlap words. */
export function chunkFixed(n, size, overlap = 0, offset = 0) {
    if (overlap >= size) throw new Error(`overlap ${overlap} must be smaller than size ${size}`);
    const stride = size - overlap;
    const out = [];
    const count = fixedCount(n, size, overlap);
    for (let i = 0; i < count; i++) out.push({ start: offset + i * stride, end: offset + Math.min(i * stride + size, n) });
    return out;
}

/**
 * Pack consecutive units (sentences) into chunks of at most `size` words.
 * When a chunk closes, trailing units totalling at most `overlap` words are
 * carried into the next one. A unit longer than `size` is cut into fixed
 * pieces first, the way a recursive splitter falls back to a finer cut.
 */
export function packUnits(units, size, overlap = 0) {
    const pieces = [];
    for (const u of units) {
        const len = u.end - u.start;
        if (len <= size) pieces.push(u);
        else pieces.push(...chunkFixed(len, size, Math.min(overlap, size - 1), u.start));
    }
    const out = [];
    let cur = [], curLen = 0;
    const width = (u) => u.end - u.start;
    for (const u of pieces) {
        const len = width(u);
        if (cur.length && curLen + len > size) {
            out.push({ start: cur[0].start, end: cur[cur.length - 1].end });
            while (cur.length && (curLen > overlap || curLen + len > size)) { curLen -= width(cur[0]); cur.shift(); }
        }
        cur.push(u);
        curLen += len;
    }
    if (cur.length) out.push({ start: cur[0].start, end: cur[cur.length - 1].end });
    return out;
}

/** One chunk per paragraph; a paragraph longer than `size` is packed by sentences. */
export function chunkParagraphs(doc, size, overlap = 0) {
    const out = [];
    doc.paragraphs.forEach((p, pi) => {
        if (p.end - p.start <= size) out.push({ start: p.start, end: p.end });
        else out.push(...packUnits(doc.sentences.filter(s => s.para === pi), size, overlap));
    });
    return out;
}

/** strategy: 'fixed' | 'sentences' | 'paragraphs'. */
export function chunkArticle(doc, strategy, size, overlap = 0) {
    if (strategy === 'fixed') return chunkFixed(doc.words.length, size, overlap);
    if (strategy === 'sentences') return packUnits(doc.sentences, size, overlap);
    return chunkParagraphs(doc, size, overlap);
}

/** Does one range contain the whole of another? */
export const covers = (chunk, span) => chunk.start <= span.start && chunk.end >= span.end;

/** Jaccard overlap of two term lists, as sets. */
export function jaccard(a, b) {
    const A = new Set(a), B = new Set(b);
    let inter = 0;
    for (const t of A) if (B.has(t)) inter++;
    const union = A.size + B.size - inter;
    return union ? inter / union : 0;
}
