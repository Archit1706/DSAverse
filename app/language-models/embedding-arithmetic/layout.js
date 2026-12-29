import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'Embedding Arithmetic – king − man + woman ≈ queen, Measured',
    description: 'Word-vector analogies on real GloVe vectors: king − man + woman, country to capital, verb tenses — how often they work, where they fail, what the subtraction and the excluded inputs contribute, and the gender bias the vectors absorbed from their training text.',
    keywords: ['embedding arithmetic', 'word analogies', 'king man woman queen', 'word2vec analogy', 'GloVe', 'vector offsets', 'embedding bias', 'gender bias in word embeddings'],
    openGraph: {
        title: 'Embedding Arithmetic – DSAverse',
        description: 'Directions in a word-vector space carry relations. Test analogies on real GloVe vectors and see when they fail.',
        images: [{ url: '/og-image.png' }],
    },
    alternates: { canonical: '/language-models/embedding-arithmetic' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/language-models/embedding-arithmetic" />
        </>
    );
}
