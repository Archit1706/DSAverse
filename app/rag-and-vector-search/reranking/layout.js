import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'Reranking – Cross-Encoders over the Top 30 Candidates',
    description: 'Retrieve 30 candidates with fast embeddings, then let a cross-encoder read the question and each page together and re-sort them. Real MiniLM and ms-marco cross-encoder scores for 28 graded questions, including the ones reranking makes worse.',
    keywords: ['reranking', 'cross-encoder', 'bi-encoder', 'two-stage retrieval', 'ms-marco MiniLM', 'candidate generation', 'RAG', 'semantic search', 'MRR', 'nDCG', 'retrieve and rerank'],
    openGraph: {
        title: 'Reranking – DSAverse',
        description: 'A cross-encoder reads the question and the page together. Watch it re-sort 30 candidates, and measure when it helps and when it cannot.',
        images: [{ url: '/og-image.png' }],
    },
    alternates: { canonical: '/rag-and-vector-search/reranking' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/rag-and-vector-search/reranking" />
        </>
    );
}
