import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'HNSW – Hierarchical Navigable Small World Graphs, ef and Recall',
    description: 'Link every vector to its near neighbours, stack sparser layers on top, and search by walking greedily down them. Step through a real HNSW search on 60 points, then turn ef and measure recall@10 and distance counts on MiniLM embeddings of this site\'s pages.',
    keywords: ['HNSW', 'hierarchical navigable small world', 'approximate nearest neighbor', 'ANN', 'vector search', 'ef', 'efSearch', 'efConstruction', 'M', 'proximity graph', 'greedy search', 'FAISS', 'pgvector', 'hnswlib', 'recall@k'],
    openGraph: {
        title: 'HNSW – DSAverse',
        description: 'A layered graph of near neighbours, searched by a greedy descent and a beam of width ef. Watch a real search, then measure what ef buys.',
        images: [{ url: '/og-image.png' }],
    },
    alternates: { canonical: '/rag-and-vector-search/hnsw' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/rag-and-vector-search/hnsw" />
        </>
    );
}
