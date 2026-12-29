import Link from 'next/link';
import {
    ArrowLeft, MessageSquareText, Scissors, ChartScatter, Calculator, ArrowRightToLine, Thermometer, GitBranch,
    Repeat, Ruler, DatabaseZap, GraduationCap, Ghost, Construction,
} from 'lucide-react';
import AiPathRibbon from '@/components/ml/AiPathRibbon';

export const metadata = {
    title: 'How Large Language Models Work – Visualized',
    description: 'How large language models work, with every number computed: BPE tokenization trained live, real GloVe word vectors, a small GPT predicting, sampling and generating text, temperature and top-p, the context window, the KV cache, training curves and why models hallucinate.',
    openGraph: {
        title: 'How Large Language Models Work – DSAverse',
        description: 'How large language models work, with every number computed: BPE tokenization trained live, real GloVe word vectors, a small GPT predicting, sampling and generating text, temperature and top-p, the context window, the KV cache, training curves and why models hallucinate.',
        images: [{ url: '/og-image.png', width: 1200, height: 630 }],
    },
};

/* AI cards describe a page by its key formula and the page it builds on, in
   place of time and space complexity, as the Math sections do. */
const languageModelTopics = [
    {
        name: 'Tokenization',
        slug: 'tokenization',
        icon: Scissors,
        description: 'Train a byte-pair tokenizer live: count adjacent pairs, merge the most frequent, repeat. Then see why "strawberry" and non-English text cost more tokens.',
        formula: 'merge the pair (a, b) with the highest count',
        prereq: 'Unicode and UTF-8',
        pattern: 'Byte-Pair Merges',
        difficulty: 'Beginner',
        available: true,
    },
    {
        name: 'Word Embeddings',
        slug: 'word-embeddings',
        icon: ChartScatter,
        description: 'Real GloVe vectors: each word is 100 numbers, similar words point the same way, and a map of them clusters by meaning.',
        formula: 'cos θ = a · b / (‖a‖ ‖b‖)',
        prereq: 'Dot Product',
        pattern: 'Meaning as Position',
        difficulty: 'Beginner',
        available: true,
    },
    {
        name: 'Embedding Arithmetic',
        slug: 'embedding-arithmetic',
        icon: Calculator,
        description: 'king − man + woman lands near queen. Directions encode relations like capital-of and past tense — and the biases of the text they were learned from.',
        formula: 'b − a + c ≈ d',
        prereq: 'Word Embeddings',
        pattern: 'Directions Are Relations',
        difficulty: 'Intermediate',
        available: true,
    },
    {
        name: 'Next-Token Prediction',
        slug: 'next-token-prediction',
        icon: ArrowRightToLine,
        description: 'From a bigram count table to a small GPT\'s probability bars over its whole vocabulary: a language model is a next-token classifier.',
        formula: 'P(xₜ | x₁ … xₜ₋₁)',
        prereq: 'Conditional Probability',
        pattern: 'Classify the Next Token',
        difficulty: 'Beginner',
        available: true,
    },
    {
        name: 'Logits, Softmax and Temperature',
        slug: 'logits-softmax-and-temperature',
        icon: Thermometer,
        description: 'Raw scores become probabilities. Temperature sharpens or flattens the distribution — it rescales confidence and adds no knowledge.',
        formula: 'pᵢ = e^(zᵢ/T) / Σⱼ e^(zⱼ/T)',
        prereq: 'Next-Token Prediction',
        pattern: 'Reshape Confidence',
        difficulty: 'Intermediate',
        available: true,
    },
    {
        name: 'Decoding Strategies',
        slug: 'decoding-strategies',
        icon: GitBranch,
        description: 'Greedy, beam search, top-k, top-p and a repetition penalty, each run on the same model with a seed you can replay.',
        formula: 'top-p: the smallest set with Σ p ≥ p',
        prereq: 'Logits, Softmax and Temperature',
        pattern: 'Search Policy',
        difficulty: 'Intermediate',
        available: true,
    },
    {
        name: 'Autoregressive Generation',
        slug: 'autoregressive-generation',
        icon: Repeat,
        description: 'Predict, sample, append, repeat — a small GPT writes a story one token at a time until it emits the end of the line.',
        formula: 'xₜ ~ P(· | x₁ … xₜ₋₁)',
        prereq: 'Decoding Strategies',
        pattern: 'Predict, Sample, Append',
        difficulty: 'Beginner',
        available: true,
    },
    {
        name: 'The Context Window',
        slug: 'the-context-window',
        icon: Ruler,
        description: 'A fixed budget of tokens. Overflow it and the oldest text is cut or slides away, while the attention grid grows with the square of the length.',
        formula: 'attention scores = n² per head',
        prereq: 'Self-Attention',
        pattern: 'Fixed Token Budget',
        difficulty: 'Intermediate',
        available: true,
    },
    {
        name: 'KV Cache',
        slug: 'kv-cache',
        icon: DatabaseZap,
        description: 'Generate with and without caching keys and values, with an operation counter: why each new token is cheap, and why memory fills up.',
        formula: 'cache = 2 × layers × n × d numbers',
        prereq: 'The Context Window',
        pattern: 'Cache, Don\'t Recompute',
        difficulty: 'Advanced',
        available: true,
    },
    {
        name: 'How LLMs Are Trained',
        slug: 'how-llms-are-trained',
        icon: GraduationCap,
        description: 'A real training log: loss and perplexity falling while the samples go from noise to stories. Then fine-tuning and preference tuning, illustrated.',
        formula: 'L = −(1/T) Σ log p(xₜ | x<ₜ),  PPL = e^L',
        prereq: 'Next-Token Prediction',
        pattern: 'Pretrain, Then Tune',
        difficulty: 'Intermediate',
        available: true,
    },
    {
        name: 'Why LLMs Hallucinate',
        slug: 'why-llms-hallucinate',
        icon: Ghost,
        description: 'A model fluently continues with names and facts it never saw together. Fluency is probability, not truth — which is why RAG exists.',
        formula: 'high P(text) ≠ true',
        prereq: 'Autoregressive Generation',
        pattern: 'Probability, Not Truth',
        difficulty: 'Intermediate',
        available: true,
    },
];

const getDifficultyColor = (d) => {
    if (d === 'Beginner') return 'bg-green-500/15 text-green-400';
    if (d === 'Intermediate') return 'bg-yellow-500/15 text-yellow-400';
    return 'bg-red-500/15 text-red-400';
};

export default function LanguageModelsPage() {
    return (
        <div className="min-h-screen bg-slate-950">
            {/* Header */}
            <div className="bg-gradient-to-r from-cyan-500 to-sky-600 text-white">
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
                    <Link href="/" className="flex items-center text-white hover:text-cyan-100 transition-colors mb-8 w-fit">
                        <ArrowLeft className="h-5 w-5 mr-2" />Back to Home
                    </Link>
                    <div className="text-center">
                        <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-white/20 mb-6">
                            <MessageSquareText className="h-8 w-8 text-white" />
                        </div>
                        <h1 className="text-4xl md:text-5xl font-bold mb-4">Language Models</h1>
                        <p className="text-xl text-cyan-100 max-w-3xl mx-auto">
                            A language model is a next-token classifier run in a loop. Watch a small GPT, trained for this site,
                            tokenize, predict, sample and generate — every probability on screen computed in your browser.
                        </p>
                    </div>
                </div>
            </div>

            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8">
                <AiPathRibbon current="language-models" />
            </div>

            {/* Cards */}
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {languageModelTopics.map(topic => {
                        const Icon = topic.available ? topic.icon : Construction;
                        const card = (
                            <div className="h-full flex flex-col bg-slate-900/70 rounded-2xl border border-slate-700/50 overflow-hidden hover:border-cyan-500/50 transition-colors group">
                                <div className={`bg-gradient-to-br from-cyan-500 to-sky-600 p-6 ${!topic.available ? 'opacity-60' : ''}`}>
                                    <div className="flex items-center justify-between">
                                        <Icon className="h-8 w-8 text-white" />
                                        <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${getDifficultyColor(topic.difficulty)}`}>
                                            {topic.difficulty}
                                        </span>
                                    </div>
                                    <h3 className="text-xl font-bold text-white mt-3">{topic.name}</h3>
                                    {!topic.available && (
                                        <span className="text-xs text-cyan-100/70">Coming Soon</span>
                                    )}
                                </div>
                                <div className="flex-1 flex flex-col p-6 gap-4">
                                    <p className="text-slate-400 text-sm leading-relaxed">{topic.description}</p>
                                    <div className="mt-auto space-y-2 text-sm">
                                        <div className="flex justify-between items-start gap-3">
                                            <span className="text-slate-500 flex-shrink-0">Key formula</span>
                                            <code className="bg-cyan-500/15 text-cyan-300 px-2 py-0.5 rounded text-xs text-right">{topic.formula}</code>
                                        </div>
                                        <div className="flex justify-between items-start gap-3">
                                            <span className="text-slate-500 flex-shrink-0">Builds on</span>
                                            <code className="bg-cyan-500/15 text-cyan-300 px-2 py-0.5 rounded text-xs text-right">{topic.prereq}</code>
                                        </div>
                                        <div className="flex justify-between items-start gap-3">
                                            <span className="text-slate-500 flex-shrink-0">Pattern</span>
                                            <code className="bg-cyan-500/15 text-cyan-300 px-2 py-0.5 rounded text-xs text-right">{topic.pattern}</code>
                                        </div>
                                    </div>
                                    {!topic.available ? (
                                        <span className="text-slate-500 text-sm">Coming Soon</span>
                                    ) : (
                                        <div className="flex items-center gap-2 text-cyan-400 text-sm font-medium group-hover:text-cyan-300 transition-colors">
                                            Start Visualization →
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                        return topic.available ? (
                            <Link key={topic.slug} href={`/language-models/${topic.slug}`} className="h-full flex flex-col">{card}</Link>
                        ) : (
                            <div key={topic.slug} className="h-full flex flex-col opacity-50 cursor-not-allowed">{card}</div>
                        );
                    })}
                </div>
            </div>

            {/* Why Learn */}
            <div className="border-t border-slate-700/50 bg-slate-900/70">
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
                    <h2 className="text-2xl font-bold text-white mb-8 text-center">Why Learn How Language Models Work?</h2>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-sm">
                        {[
                            { title: 'No Magic, Just a Loop', body: 'Every chatbot reply is the same step repeated: score every token in the vocabulary, turn the scores into probabilities, pick one, append it. Once you have watched it happen with real numbers, the behaviour stops being mysterious.' },
                            { title: 'Explain the Quirks', body: 'Why a model cannot count the r\'s in "strawberry", why it forgets the start of a long chat, why replies get slower and pricier as they grow, why it states falsehoods with confidence — each one follows from a mechanism on these pages.' },
                            { title: 'Use the Knobs Well', body: 'Temperature, top-p, context length and caching are settings you will meet in every LLM API. Knowing what each one does to the distribution lets you choose them on purpose instead of by folklore.' },
                        ].map(item => (
                            <div key={item.title} className="bg-slate-800/50 rounded-xl p-5 border border-slate-700/50">
                                <h3 className="text-cyan-400 font-semibold mb-2">{item.title}</h3>
                                <p className="text-slate-400 leading-relaxed">{item.body}</p>
                            </div>
                        ))}
                    </div>
                </div>
            </div>
        </div>
    );
}
