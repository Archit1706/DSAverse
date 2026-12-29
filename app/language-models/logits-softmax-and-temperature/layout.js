import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'Logits, Softmax and Temperature – How Scores Become Probabilities',
    description: 'Take a small GPT\'s 640 raw scores and turn them into probabilities step by step: exponentiate, normalise, subtract the max. Then slide the temperature and watch entropy rise and fall while the ranking never changes.',
    keywords: ['logits', 'softmax', 'temperature', 'entropy', 'softmax temperature', 'numerical stability', 'log-sum-exp', 'language model sampling', 'calibration'],
    openGraph: {
        title: 'Logits, Softmax and Temperature – DSAverse',
        description: 'Raw scores to probabilities, and what temperature really changes: confidence, not knowledge.',
        images: [{ url: '/og-image.png' }],
    },
    alternates: { canonical: '/language-models/logits-softmax-and-temperature' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/language-models/logits-softmax-and-temperature" />
        </>
    );
}
