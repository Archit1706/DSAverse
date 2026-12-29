import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'How LLMs Are Trained – Loss Curves, Fine-Tuning and Preferences',
    description: 'Follow a small GPT\'s real training log from random weights to fluent stories: cross-entropy loss and perplexity at every checkpoint, why the loss never reaches zero, a bigram model you can train live in your browser, then supervised fine-tuning and preference tuning, illustrated with the model\'s own probabilities.',
    keywords: ['how LLMs are trained', 'pretraining', 'cross-entropy loss', 'perplexity', 'training curve', 'supervised fine-tuning', 'SFT', 'RLHF', 'DPO', 'preference tuning', 'GPT'],
    openGraph: {
        title: 'How LLMs Are Trained – DSAverse',
        description: 'A real training log, a loss you can see hit its floor, and a model you can train in your browser.',
        images: [{ url: '/og-image.png' }],
    },
    alternates: { canonical: '/language-models/how-llms-are-trained' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/language-models/how-llms-are-trained" />
        </>
    );
}
