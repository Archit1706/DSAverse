import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'The RAG Pipeline – From Question to Cited Answer',
    description: 'Follow a question about this site through retrieval, fusion, reranking and context assembly to a cited, extractive answer and the exact prompt a language model would receive. Every stage runs in your browser on real data.',
    keywords: ['RAG', 'retrieval-augmented generation', 'RAG pipeline', 'hybrid retrieval', 'reranking', 'prompt', 'citations', 'grounded answers', 'extractive question answering', 'hallucination', 'LLM'],
    openGraph: {
        title: 'The RAG Pipeline – DSAverse',
        description: 'Embed, search, fuse, rerank, assemble, answer. Run every stage on a real question, then break one and see where the answer goes wrong.',
        images: [{ url: '/og-image.png' }],
    },
    alternates: { canonical: '/rag-and-vector-search/the-rag-pipeline' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/rag-and-vector-search/the-rag-pipeline" />
        </>
    );
}
