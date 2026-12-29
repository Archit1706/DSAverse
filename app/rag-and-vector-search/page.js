import Link from 'next/link';
import {
    ArrowLeft, FileSearch, TextQuote, Radius, Scissors, ScanSearch, Waypoints, Binary, Blend, ListOrdered,
    FileStack, Workflow, Target, Construction,
} from 'lucide-react';
import AiPathRibbon from '@/components/ml/AiPathRibbon';

export const metadata = {
    title: 'RAG and Vector Search Visualizer – HNSW, Embeddings',
    description: 'Retrieval-augmented generation with every number computed: MiniLM sentence embeddings, cosine and Euclidean similarity, chunking, brute-force and IVF search, HNSW graphs, product quantization, BM25 and hybrid search, cross-encoder reranking, context assembly and retrieval metrics on graded queries.',
    openGraph: {
        title: 'RAG and Vector Search Visualizer – DSAverse',
        description: 'Retrieval-augmented generation with every number computed: MiniLM sentence embeddings, cosine and Euclidean similarity, chunking, brute-force and IVF search, HNSW graphs, product quantization, BM25 and hybrid search, cross-encoder reranking, context assembly and retrieval metrics on graded queries.',
        images: [{ url: '/og-image.png', width: 1200, height: 630 }],
    },
};

/* AI cards describe a page by its key formula and the page it builds on, in
   place of time and space complexity, as the Math sections do. */
const ragTopics = [
    {
        name: 'Sentence Embeddings',
        slug: 'sentence-embeddings',
        icon: TextQuote,
        description: 'Average a sentence\'s word vectors and "the dog bit the man" equals "the man bit the dog". A trained encoder, MiniLM, maps whole sentences to 384 numbers that keep meanings apart.',
        formula: 'e(text) ∈ ℝ³⁸⁴, ‖e‖ = 1',
        prereq: 'Word Embeddings',
        pattern: 'One Vector per Text',
        difficulty: 'Beginner',
        available: true,
    },
    {
        name: 'Similarity Metrics',
        slug: 'similarity-metrics',
        icon: Radius,
        description: 'Drag two vectors and watch cosine, dot product and Euclidean distance disagree — until the vectors are normalised, when all three rank everything the same way.',
        formula: 'cos θ = a · b / (‖a‖ ‖b‖)',
        prereq: 'Dot Product',
        pattern: 'Angle, Length, Distance',
        difficulty: 'Beginner',
        available: true,
    },
    {
        name: 'Chunking',
        slug: 'chunking',
        icon: Scissors,
        description: 'Split an article into fixed-size, sentence or paragraph chunks with overlap, and see which questions each split can still answer.',
        formula: 'stride = size − overlap',
        prereq: 'Sentence Embeddings',
        pattern: 'Split Before You Embed',
        difficulty: 'Beginner',
        available: true,
    },
    {
        name: 'Nearest-Neighbor Search',
        slug: 'nearest-neighbor-search',
        icon: ScanSearch,
        description: 'Scan every vector with a top-k heap, then cluster them into an inverted file and probe only the nearest cells. nprobe trades recall for speed.',
        formula: 'cost ≈ nlist + (nprobe / nlist) · N',
        prereq: 'Heaps',
        pattern: 'Exact, Then Approximate',
        difficulty: 'Intermediate',
        available: true,
    },
    {
        name: 'HNSW',
        slug: 'hnsw',
        icon: Waypoints,
        description: 'A layered graph of near neighbours: drop in at the sparse top layer, walk greedily towards the query and descend. The ef setting buys recall with comparisons.',
        formula: 'P(level ≥ l) = M^(−l)',
        prereq: 'Nearest-Neighbor Search',
        pattern: 'Navigable Small World',
        difficulty: 'Advanced',
        available: true,
    },
    {
        name: 'Product Quantization',
        slug: 'product-quantization',
        icon: Binary,
        description: 'Cut each vector into slices and store only the id of each slice\'s nearest centroid. One lookup table per query makes every distance a sum of m numbers.',
        formula: 'd(q, x) ≈ Σⱼ T[j][codeⱼ]',
        prereq: 'Nearest-Neighbor Search',
        pattern: 'Compress, Then Compare',
        difficulty: 'Advanced',
        available: true,
    },
    {
        name: 'Keyword vs Semantic Search',
        slug: 'keyword-vs-semantic-search',
        icon: Blend,
        description: 'BM25 matches the exact words you typed; embeddings match what you meant. Reciprocal rank fusion keeps the strengths of both.',
        formula: 'RRF(d) = Σ 1 / (60 + rank)',
        prereq: 'Sentence Embeddings',
        pattern: 'Hybrid Retrieval',
        difficulty: 'Intermediate',
        available: true,
    },
    {
        name: 'Reranking',
        slug: 'reranking',
        icon: ListOrdered,
        description: 'Retrieve 30 candidates cheaply, then let a cross-encoder read the query and each page together and re-sort the top 5.',
        formula: 'score = f(query, page), read jointly',
        prereq: 'Keyword vs Semantic Search',
        pattern: 'Retrieve Wide, Rerank Narrow',
        difficulty: 'Intermediate',
        available: true,
    },
    {
        name: 'Context Assembly',
        slug: 'context-assembly',
        icon: FileStack,
        description: 'Fit the retrieved passages into a token budget: drop near-duplicates, choose an order, number the sources for citation, and keep the best ones out of the middle.',
        formula: 'Σ tokens ≤ budget',
        prereq: 'The Context Window',
        pattern: 'Pack the Prompt',
        difficulty: 'Intermediate',
        available: true,
    },
    {
        name: 'The RAG Pipeline',
        slug: 'the-rag-pipeline',
        icon: Workflow,
        description: 'Ask a question about this site and follow it through every stage — embed, search, rerank, assemble — to a cited, extractive answer and the exact prompt an LLM would receive.',
        formula: 'answer = LLM(question + top-k passages)',
        prereq: 'Context Assembly',
        pattern: 'Retrieve, Then Generate',
        difficulty: 'Intermediate',
        available: true,
    },
    {
        name: 'Evaluating Retrieval',
        slug: 'evaluating-retrieval',
        icon: Target,
        description: 'Recall@k, precision@k, MRR and nDCG on 28 graded queries: score keyword, semantic, hybrid and reranked search, and see what each metric rewards.',
        formula: 'nDCG@k = DCG@k / IDCG@k',
        prereq: 'Reranking',
        pattern: 'Measure Before Tuning',
        difficulty: 'Intermediate',
        available: true,
    },
];

const getDifficultyColor = (d) => {
    if (d === 'Beginner') return 'bg-green-500/15 text-green-400';
    if (d === 'Intermediate') return 'bg-yellow-500/15 text-yellow-400';
    return 'bg-red-500/15 text-red-400';
};

export default function RagPage() {
    return (
        <div className="min-h-screen bg-slate-950">
            {/* Header */}
            <div className="bg-gradient-to-r from-pink-500 to-fuchsia-600 text-white">
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
                    <Link href="/" className="flex items-center text-white hover:text-pink-100 transition-colors mb-8 w-fit">
                        <ArrowLeft className="h-5 w-5 mr-2" />Back to Home
                    </Link>
                    <div className="text-center">
                        <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-white/20 mb-6">
                            <FileSearch className="h-8 w-8 text-white" />
                        </div>
                        <h1 className="text-4xl md:text-5xl font-bold mb-4">RAG and Vector Search</h1>
                        <p className="text-xl text-pink-100 max-w-3xl mx-auto">
                            A language model only knows what it was trained on. Retrieval finds the right passages and puts them in the prompt.
                            Search this site&apos;s own pages with real MiniLM embeddings, real indexes and real relevance judgements.
                        </p>
                    </div>
                </div>
            </div>

            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8">
                <AiPathRibbon current="rag-and-vector-search" />
            </div>

            {/* Cards */}
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {ragTopics.map(topic => {
                        const Icon = topic.available ? topic.icon : Construction;
                        const card = (
                            <div className="h-full flex flex-col bg-slate-900/70 rounded-2xl border border-slate-700/50 overflow-hidden hover:border-pink-500/50 transition-colors group">
                                <div className={`bg-gradient-to-br from-pink-500 to-fuchsia-600 p-6 ${!topic.available ? 'opacity-60' : ''}`}>
                                    <div className="flex items-center justify-between">
                                        <Icon className="h-8 w-8 text-white" />
                                        <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${getDifficultyColor(topic.difficulty)}`}>
                                            {topic.difficulty}
                                        </span>
                                    </div>
                                    <h3 className="text-xl font-bold text-white mt-3">{topic.name}</h3>
                                    {!topic.available && (
                                        <span className="text-xs text-pink-100/70">Coming Soon</span>
                                    )}
                                </div>
                                <div className="flex-1 flex flex-col p-6 gap-4">
                                    <p className="text-slate-400 text-sm leading-relaxed">{topic.description}</p>
                                    <div className="mt-auto space-y-2 text-sm">
                                        <div className="flex justify-between items-start gap-3">
                                            <span className="text-slate-500 flex-shrink-0">Key formula</span>
                                            <code className="bg-pink-500/15 text-pink-300 px-2 py-0.5 rounded text-xs text-right">{topic.formula}</code>
                                        </div>
                                        <div className="flex justify-between items-start gap-3">
                                            <span className="text-slate-500 flex-shrink-0">Builds on</span>
                                            <code className="bg-pink-500/15 text-pink-300 px-2 py-0.5 rounded text-xs text-right">{topic.prereq}</code>
                                        </div>
                                        <div className="flex justify-between items-start gap-3">
                                            <span className="text-slate-500 flex-shrink-0">Pattern</span>
                                            <code className="bg-pink-500/15 text-pink-300 px-2 py-0.5 rounded text-xs text-right">{topic.pattern}</code>
                                        </div>
                                    </div>
                                    {!topic.available ? (
                                        <span className="text-slate-500 text-sm">Coming Soon</span>
                                    ) : (
                                        <div className="flex items-center gap-2 text-pink-400 text-sm font-medium group-hover:text-pink-300 transition-colors">
                                            Start Visualization →
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                        return topic.available ? (
                            <Link key={topic.slug} href={`/rag-and-vector-search/${topic.slug}`} className="h-full flex flex-col">{card}</Link>
                        ) : (
                            <div key={topic.slug} className="h-full flex flex-col opacity-50 cursor-not-allowed">{card}</div>
                        );
                    })}
                </div>
            </div>

            {/* Why Learn */}
            <div className="border-t border-slate-700/50 bg-slate-900/70">
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
                    <h2 className="text-2xl font-bold text-white mb-8 text-center">Why Learn Retrieval?</h2>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-sm">
                        {[
                            { title: 'Most Failures Are Retrieval Failures', body: 'When a RAG system answers wrongly, the model was usually handed the wrong passages, or the right one buried in the middle. Knowing how each stage ranks text tells you where to look first.' },
                            { title: 'Every Vector Database Uses These', body: 'IVF, HNSW and product quantization are the indexes behind FAISS, pgvector, Qdrant, Milvus and the hosted vector stores. Their settings — nprobe, M, ef, m — are the knobs you will be asked to tune.' },
                            { title: 'Measure, Don\'t Guess', body: 'Keyword search, embeddings, hybrid fusion and reranking each win on different queries. Recall, MRR and nDCG on a set of graded questions are how you decide which one your data needs.' },
                        ].map(item => (
                            <div key={item.title} className="bg-slate-800/50 rounded-xl p-5 border border-slate-700/50">
                                <h3 className="text-pink-400 font-semibold mb-2">{item.title}</h3>
                                <p className="text-slate-400 leading-relaxed">{item.body}</p>
                            </div>
                        ))}
                    </div>
                </div>
            </div>
        </div>
    );
}
