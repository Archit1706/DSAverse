import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'Chunking for RAG – Fixed-Size, Sentence and Paragraph Splits with Overlap',
    description: 'Cut an article into fixed-size, sentence and paragraph chunks with adjustable size and overlap, and count which of ten questions each split can still answer. See MiniLM truncate a long text at 256 word pieces, overlap rescue answers at the cut points, and a size sweep measure the trade-off.',
    keywords: ['chunking', 'text splitting', 'chunk size', 'chunk overlap', 'RAG', 'retrieval-augmented generation', 'sentence splitting', 'BM25', 'embedding truncation', 'vector search'],
    openGraph: {
        title: 'Chunking – DSAverse',
        description: 'Too small and answers are cut in two; too large and the answer is a sliver of what is sent. Measure it on a real article.',
        images: [{ url: '/og-image.png' }],
    },
    alternates: { canonical: '/rag-and-vector-search/chunking' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/rag-and-vector-search/chunking" />
        </>
    );
}
