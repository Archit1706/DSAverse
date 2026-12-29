import Navbar from '@/components/Navbar';
import Footer from '@/components/Footer';

export const metadata = {
    title: { template: '%s – Language Models | DSAverse', default: 'Language Models | DSAverse' },
    description: 'How large language models work, computed live: train a BPE tokenizer, explore real GloVe word vectors, watch a small GPT predict, sample and generate text token by token, and see why the KV cache, the context window and hallucination behave the way they do.',
    keywords: ['language models', 'LLM', 'tokenization', 'BPE', 'word embeddings', 'next-token prediction', 'softmax temperature', 'top-p sampling', 'KV cache', 'context window', 'hallucination'],
    openGraph: {
        title: 'Language Models Visualizers – DSAverse',
        description: 'A language model is a next-token classifier run in a loop. Watch a real one do it, every number computed in your browser.',
        images: [{ url: '/og-image.png', width: 1200, height: 630 }],
    },
    alternates: { canonical: '/language-models' },
};

export default function LanguageModelsLayout({ children }) {
    return (
        <>
            <Navbar />
            <main className="pt-16">{children}</main>
            <Footer />
        </>
    );
}
