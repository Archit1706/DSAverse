import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'Next-Token Prediction – From Bigram Counts to a Small GPT',
    description: 'A language model is a next-token classifier. Count bigrams over 12,000 stories, then watch a small GPT spread probability over all 640 tokens using the whole context — and score each prediction with cross-entropy loss, −ln p.',
    keywords: ['next-token prediction', 'language model', 'bigram model', 'n-gram', 'cross-entropy loss', 'perplexity', 'GPT', 'probability distribution over tokens'],
    openGraph: {
        title: 'Next-Token Prediction – DSAverse',
        description: 'Bigram counts against a small GPT: what each one can see, and how a prediction is scored.',
        images: [{ url: '/og-image.png' }],
    },
    alternates: { canonical: '/language-models/next-token-prediction' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/language-models/next-token-prediction" />
        </>
    );
}
