import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'Decoding Strategies – Greedy, Beam Search, Top-k and Top-p',
    description: 'One model, one probability distribution, many ways to pick the next token. Run greedy decoding, beam search, seeded sampling, top-k, top-p and a repetition penalty on a small GPT and see what each one costs.',
    keywords: ['decoding strategies', 'greedy decoding', 'beam search', 'top-k sampling', 'top-p sampling', 'nucleus sampling', 'repetition penalty', 'temperature sampling', 'language model generation'],
    openGraph: {
        title: 'Decoding Strategies – DSAverse',
        description: 'Greedy, beam search, top-k, top-p and a repetition penalty, run live on a small GPT with a seed you can replay.',
        images: [{ url: '/og-image.png' }],
    },
    alternates: { canonical: '/language-models/decoding-strategies' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/language-models/decoding-strategies" />
        </>
    );
}
