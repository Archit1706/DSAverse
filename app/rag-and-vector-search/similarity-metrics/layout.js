import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'Similarity Metrics – Cosine vs Dot Product vs Euclidean Distance',
    description: 'Drag a query and four documents and watch cosine similarity, dot product and Euclidean distance pick different winners. Then normalise every vector and all three rank identically — as they do on real MiniLM embeddings, while raw dot product on un-normalised vectors puts one long page first for 23 of 28 questions.',
    keywords: ['cosine similarity', 'dot product', 'Euclidean distance', 'vector normalization', 'similarity metric', 'vector search', 'embeddings', 'maximum inner product search', 'RAG'],
    openGraph: {
        title: 'Similarity Metrics – DSAverse',
        description: 'Cosine, dot product and Euclidean distance disagree until the vectors have length 1. See it on draggable vectors and real embeddings.',
        images: [{ url: '/og-image.png' }],
    },
    alternates: { canonical: '/rag-and-vector-search/similarity-metrics' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/rag-and-vector-search/similarity-metrics" />
        </>
    );
}
