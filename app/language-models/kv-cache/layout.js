import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'KV Cache – Generate Without Recomputing Every Token',
    description: 'Run a small GPT with and without a key-value cache and count the work: every cached step gives bit-for-bit the same logits while skipping the rows it already computed. See two classic cache bugs break the output, and why the cache fills memory.',
    keywords: ['KV cache', 'key value cache', 'transformer inference', 'autoregressive decoding', 'attention keys and values', 'LLM inference cost', 'GPU memory', 'GPT'],
    openGraph: {
        title: 'KV Cache – DSAverse',
        description: 'Keep each token\'s keys and values once: same logits, far less work, and a cache that grows with every token.',
        images: [{ url: '/og-image.png' }],
    },
    alternates: { canonical: '/language-models/kv-cache' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/language-models/kv-cache" />
        </>
    );
}
