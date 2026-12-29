import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'Tokenization – Byte-Pair Encoding Trained Live',
    description: 'Train a byte-pair-encoding tokenizer in your browser: count adjacent pairs, merge the most frequent, repeat — and get the exact tokenizer a small GPT uses. Then tokenize your own text and see why "strawberry" and non-English text cost more tokens.',
    keywords: ['tokenization', 'BPE', 'byte pair encoding', 'tokenizer', 'subword tokenization', 'UTF-8', 'GPT tokenizer', 'tokens per word', 'strawberry tokens'],
    openGraph: {
        title: 'Tokenization – DSAverse',
        description: 'Models see token ids, not letters. Train BPE live and watch a vocabulary grow one merge at a time.',
        images: [{ url: '/og-image.png' }],
    },
    alternates: { canonical: '/language-models/tokenization' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/language-models/tokenization" />
        </>
    );
}
