import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'Keyword vs Semantic Search – BM25, Embeddings and Hybrid RRF',
    description: 'Work a BM25 score by hand, see which questions keyword search and MiniLM embeddings each answer, and fuse the two rankings with reciprocal rank fusion. Every score is computed over 202 real pages and 28 graded questions.',
    keywords: ['BM25', 'keyword search', 'semantic search', 'hybrid search', 'reciprocal rank fusion', 'RRF', 'sparse vs dense retrieval', 'inverse document frequency', 'term frequency saturation', 'embeddings', 'information retrieval', 'RAG'],
    openGraph: {
        title: 'Keyword vs Semantic Search – DSAverse',
        description: 'BM25 matches words, embeddings match meaning. Score both by hand, fuse them by rank, and measure whether the hybrid really wins.',
        images: [{ url: '/og-image.png' }],
    },
    alternates: { canonical: '/rag-and-vector-search/keyword-vs-semantic-search' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/rag-and-vector-search/keyword-vs-semantic-search" />
        </>
    );
}
