import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'Autoregressive Generation – Predict, Sample, Append, Repeat',
    description: 'Watch a small GPT write a whole story one token at a time: predict a distribution, sample a token, append it, and run again on the longer text until the stop token. See why every step re-reads everything and why one changed token changes the rest.',
    keywords: ['autoregressive generation', 'text generation', 'language model', 'stop token', 'end of sequence', 'sampling loop', 'GPT', 'exposure bias'],
    openGraph: {
        title: 'Autoregressive Generation – DSAverse',
        description: 'Predict, sample, append, repeat: a small GPT writes a story token by token until it stops.',
        images: [{ url: '/og-image.png' }],
    },
    alternates: { canonical: '/language-models/autoregressive-generation' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/language-models/autoregressive-generation" />
        </>
    );
}
