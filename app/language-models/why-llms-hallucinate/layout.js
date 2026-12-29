import RelatedPages from '@/components/RelatedPages';

export const metadata = {
    title: 'Why LLMs Hallucinate – Plausible Is Not True',
    description: 'Watch a small GPT invent a fact: at a point where a story introduces a new character it spreads its bets over sixteen names, then sampling writes one as if it were certain. See which names it copies and which it guesses, check its calibration on held-out stories, make it contradict its own text with temperature, and find out why pasting the right fact into the prompt does not help this model.',
    keywords: ['LLM hallucination', 'why do LLMs hallucinate', 'language model calibration', 'expected calibration error', 'temperature', 'sampling', 'confabulation', 'retrieval-augmented generation', 'GPT'],
    openGraph: {
        title: 'Why LLMs Hallucinate – DSAverse',
        description: 'A real model guessing a name, writing it as fact, and copying its own invention.',
        images: [{ url: '/og-image.png' }],
    },
    alternates: { canonical: '/language-models/why-llms-hallucinate' },
};

export default function Layout({ children }) {
    return (
        <>
            {children}
            <RelatedPages route="/language-models/why-llms-hallucinate" />
        </>
    );
}
