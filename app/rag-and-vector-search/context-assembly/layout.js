import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'Context Assembly – Token Budgets, Deduplication and Ordering',
    description: 'Turn a ranked list of passages into a prompt: drop near-duplicates, pack what fits in a token budget, number the sources and choose an order. Real token counts, with recall and wasted tokens measured over 28 questions.',
    keywords: ['context assembly', 'prompt construction', 'token budget', 'context window', 'deduplication', 'lost in the middle', 'citations', 'RAG prompt', 'passage ordering', 'retrieval-augmented generation'],
    openGraph: {
        title: 'Context Assembly – DSAverse',
        description: 'What goes into the prompt, in what order, and what gets left out. Pack a token budget by hand and measure what each choice costs.',
        images: [{ url: '/og-image.png' }],
    },
    alternates: { canonical: '/rag-and-vector-search/context-assembly' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/rag-and-vector-search/context-assembly" />
        </>
    );
}
