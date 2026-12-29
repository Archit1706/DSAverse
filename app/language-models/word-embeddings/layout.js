import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'Word Embeddings – Real GloVe Vectors and Cosine Similarity',
    description: 'Explore real GloVe word vectors: every word is 100 numbers, cosine similarity measures the angle between them, nearest neighbours cluster by meaning, and a 2D or 3D map shows what a projection keeps and loses. Includes why antonyms sit closer together than synonyms.',
    keywords: ['word embeddings', 'GloVe', 'word vectors', 'cosine similarity', 'nearest neighbours', 'embedding space', 'PCA word map', 'distributional semantics'],
    openGraph: {
        title: 'Word Embeddings – DSAverse',
        description: 'Each word is 100 numbers. Measure the angles between real GloVe vectors and map them in 2D and 3D.',
        images: [{ url: '/og-image.png' }],
    },
    alternates: { canonical: '/language-models/word-embeddings' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/language-models/word-embeddings" />
        </>
    );
}
