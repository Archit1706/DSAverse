import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'Evaluating Retrieval – Recall@k, Precision@k, MRR and nDCG',
    description: 'Compute recall@k, precision@k, MRR and nDCG by hand on graded questions, then score keyword, semantic, hybrid and reranked search with all four and check whether the differences survive a bootstrap.',
    keywords: ['retrieval evaluation', 'recall@k', 'precision@k', 'MRR', 'mean reciprocal rank', 'nDCG', 'DCG', 'graded relevance', 'bootstrap', 'search quality', 'RAG evaluation'],
    openGraph: {
        title: 'Evaluating Retrieval – DSAverse',
        description: 'Four metrics, four search systems, 28 graded questions. Work each metric by hand, then ask whether the winner is really the winner.',
        images: [{ url: '/og-image.png' }],
    },
    alternates: { canonical: '/rag-and-vector-search/evaluating-retrieval' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/rag-and-vector-search/evaluating-retrieval" />
        </>
    );
}
