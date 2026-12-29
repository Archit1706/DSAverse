import Navbar from '@/components/Navbar';
import Footer from '@/components/Footer';

export const metadata = {
    title: { template: '%s – RAG and Vector Search | DSAverse', default: 'RAG and Vector Search | DSAverse' },
    description: 'Retrieval-augmented generation, computed live: real MiniLM sentence embeddings, similarity metrics, chunking, exact and approximate nearest-neighbour search (IVF, HNSW, product quantization), BM25 and hybrid search, cross-encoder reranking, context assembly and retrieval metrics on graded queries.',
    keywords: ['RAG', 'retrieval-augmented generation', 'vector search', 'sentence embeddings', 'cosine similarity', 'chunking', 'HNSW', 'IVF', 'product quantization', 'BM25', 'hybrid search', 'reranking', 'nDCG'],
    openGraph: {
        title: 'RAG and Vector Search Visualizers – DSAverse',
        description: 'Find the right passages, then hand them to a model. Every embedding, index and score on these pages is real.',
        images: [{ url: '/og-image.png', width: 1200, height: 630 }],
    },
    alternates: { canonical: '/rag-and-vector-search' },
};

export default function RagLayout({ children }) {
    return (
        <>
            <Navbar />
            <main className="pt-16">{children}</main>
            <Footer />
        </>
    );
}
