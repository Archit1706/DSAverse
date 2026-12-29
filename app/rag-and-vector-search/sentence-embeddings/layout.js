import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'Sentence Embeddings – Averaged Word Vectors vs MiniLM',
    description: 'Turn a whole sentence into one vector. Average its GloVe word vectors and "the dog bit the man" becomes identical to "the man bit the dog"; a trained encoder, all-MiniLM-L6-v2, maps sentences to 384 numbers that keep meanings apart. Compare both on real sentence pairs and on searching this site\'s own pages.',
    keywords: ['sentence embeddings', 'sentence transformers', 'all-MiniLM-L6-v2', 'average word vectors', 'GloVe', 'SIF', 'semantic search', 'cosine similarity', 'RAG'],
    openGraph: {
        title: 'Sentence Embeddings – DSAverse',
        description: 'Why averaging word vectors fails, and what a trained sentence encoder does instead — with real MiniLM vectors.',
        images: [{ url: '/og-image.png' }],
    },
    alternates: { canonical: '/rag-and-vector-search/sentence-embeddings' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/rag-and-vector-search/sentence-embeddings" />
        </>
    );
}
