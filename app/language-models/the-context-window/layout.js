import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'The Context Window – Truncation, Sliding and the n² Attention Grid',
    description: 'A language model reads a fixed number of tokens. See a small GPT lose a word the moment it slides out of its 64-token window, fail to use one that is still inside, and watch the attention grid grow with the square of the length.',
    keywords: ['context window', 'context length', 'truncation', 'sliding window', 'attention cost', 'quadratic attention', 'position embeddings', 'long context', 'GPT'],
    openGraph: {
        title: 'The Context Window – DSAverse',
        description: 'A fixed token budget: what falls out, what stays unused, and why the attention grid grows as n².',
        images: [{ url: '/og-image.png' }],
    },
    alternates: { canonical: '/language-models/the-context-window' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/language-models/the-context-window" />
        </>
    );
}
