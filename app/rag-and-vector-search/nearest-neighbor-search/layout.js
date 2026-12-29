import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'Nearest-Neighbor Search – Top-k Heaps and IVF Indexes with nprobe',
    description: 'Find the closest vectors to a query two ways: scan them all with a top-k max-heap, or file them into k-means cells first and probe only the nearest few. Step through a real heap and a real inverted file, then measure recall@10 against nprobe on MiniLM embeddings of this site\'s pages.',
    keywords: ['nearest neighbor search', 'k nearest neighbors', 'top-k heap', 'IVF', 'inverted file index', 'nprobe', 'nlist', 'approximate nearest neighbor', 'ANN', 'vector search', 'FAISS', 'pgvector', 'recall@k'],
    openGraph: {
        title: 'Nearest-Neighbor Search – DSAverse',
        description: 'Exact search with a top-k heap, then an inverted file that probes only the nearest cells. See what nprobe costs and what it misses.',
        images: [{ url: '/og-image.png' }],
    },
    alternates: { canonical: '/rag-and-vector-search/nearest-neighbor-search' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/rag-and-vector-search/nearest-neighbor-search" />
        </>
    );
}
