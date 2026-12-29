"use client";

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import {
    ArrowLeft, Compass, MousePointer2, Binary, Hand, Layers3, Scissors, Columns3, Languages, CheckCircle, XCircle, Wrench,
} from 'lucide-react';
import { trainBPE, makeTokenizer, pretokenize } from '@/lib/ml/bpe';
import { storyCorpus, generateStories } from '@/lib/ml/stories';
import TokenStrip from '@/components/ml/TokenStrip';
import ShapeTag from '@/components/ml/ShapeTag';
import SourceChip from '@/components/ml/SourceChip';
import InCode from '@/components/ml/InCode';
import Tex from '@/components/math/Tex';
import ParamSlider from '@/components/math/ParamSlider';
import GuidedPlayer, { useStepPlayback, ExplanationBox, ModeTabs, Misconception, BreakNote, LoadingCard } from '@/components/ml/GuidedPlayer';
import { usePredict, PredictPrompt } from '@/components/PredictStep';

/* ── what the tour trains on ──────────────────────────────
   Act 2 runs BPE on a corpus small enough to count by eye, so the learner
   can work out each merge before it happens. Act 3 runs the same code on
   the tiny GPT's real training text — 12,000 generated stories — and the
   384 merges it learns are, merge for merge, the tokenizer the model uses
   on every other page in this section. */

const TINY_PRESETS = [
    { label: 'hug · pun · bun', words: [['hug', 10], ['pug', 5], ['pun', 12], ['bun', 4], ['hugs', 5]] },
    { label: 'low · newest · widest', words: [['low', 5], ['lower', 2], ['newest', 6], ['widest', 3]] },
    { label: 'cat · that · the', words: [['cat', 4], ['hat', 7], ['that', 9], ['chat', 3], ['the', 8]] },
    { label: 'play · saying · player', words: [['play', 8], ['player', 3], ['playing', 5], ['say', 6], ['saying', 4], ['sing', 7]] },
];
const TINY_MERGES = 5;
const SCALE_MERGES = 3;
const FULL_VOCAB = 640;
const SAMPLE = 'One day, Mia went to the park. She found a red ball under a tree.';
const ENCODE_WORD = ' followed';
const LANGUAGES = [
    { name: 'English', text: SAMPLE },
    { name: 'Spanish', text: 'Un día, Mía fue al parque. Encontró una pelota roja debajo de un árbol.' },
    { name: 'German', text: 'Eines Tages ging Mia in den Park. Sie fand einen roten Ball unter einem Baum.' },
    { name: 'Chinese', text: '有一天，米娅去了公园。她在树下找到了一个红色的球。' },
];

const ACTS = [
    { id: 1, label: 'Bytes', icon: Binary },
    { id: 2, label: 'By hand', icon: Hand },
    { id: 3, label: 'At scale', icon: Layers3 },
    { id: 4, label: 'Encode', icon: Scissors },
    { id: 5, label: 'Compare', icon: Columns3 },
    { id: 6, label: 'Costs', icon: Languages },
];

const enc = new TextEncoder();
const num = (n) => n.toLocaleString('en-US');
const vis = (t) => t.replace(/ /g, '␣').replace(/\n/g, '↵');
const qt = (t) => `“${vis(t)}”`;
const texStr = (t) => `\\text{${vis(t).replace(/[\\{}$&#%_^~]/g, c => `\\${c}`)}}`;
const bytesOf = (t) => Array.from(enc.encode(t));
const wordsIn = (t) => t.match(/\S+/g) ?? [];

const tinyText = (words) => words.flatMap(([w, n]) => Array(n).fill(w)).join('\n');

/** Every adjacent occurrence of (a, b), overlapping, as BPE counts them. */
function pairTimes(ids, a, b) {
    let c = 0;
    for (let i = 0; i < ids.length - 1; i++) if (ids[i] === a && ids[i + 1] === b) c++;
    return c;
}

/** Every pair's weighted count over a word list, most frequent first (ties by byte order, as training breaks them). */
function pairTally(segs) {
    const t = new Map();
    for (const { ids, n } of segs) for (let i = 0; i < ids.length - 1; i++) {
        const key = ids[i] * 65536 + ids[i + 1];
        t.set(key, (t.get(key) ?? 0) + n);
    }
    return [...t].sort((x, y) => y[1] - x[1] || x[0] - y[0]).map(([key, count]) => ({ a: Math.floor(key / 65536), b: key % 65536, count }));
}

function applyMerge(ids, a, b, id) {
    const out = [];
    for (let i = 0; i < ids.length; i++) {
        if (i < ids.length - 1 && ids[i] === a && ids[i + 1] === b) { out.push(id); i++; }
        else out.push(ids[i]);
    }
    return out;
}

/** Encode one word the way a trained tokenizer does — repeatedly apply the
    earliest-learned merge present — keeping every intermediate split. */
function encodeTrace(word, merges) {
    const rank = new Map(merges.map((m, r) => [`${m.a},${m.b}`, r]));
    let ids = bytesOf(word);
    const trail = [{ ids, rank: null }];
    for (;;) {
        let best = -1, bestRank = Infinity;
        for (let i = 0; i < ids.length - 1; i++) {
            const r = rank.get(`${ids[i]},${ids[i + 1]}`);
            if (r !== undefined && r < bestRank) { bestRank = r; best = i; }
        }
        if (best < 0) break;
        const m = merges[bestRank];
        ids = applyMerge(ids, m.a, m.b, m.id);
        trail.push({ ids, rank: bestRank });
    }
    return trail;
}

const pairLabel = (tok, p) => `${vis(tok.tokenLabel(p.a))} + ${vis(tok.tokenLabel(p.b))}`;

function corpusStats(text) {
    const counts = new Map();
    for (const w of pretokenize(text)) counts.set(w, (counts.get(w) ?? 0) + 1);
    const top = [...counts].sort((a, b) => b[1] - a[1]);
    return { words: top.reduce((s, [, n]) => s + n, 0), distinct: counts.size, bytes: enc.encode(text).length, top: top.slice(0, 8) };
}

const generateSteps = (corpus, presetIndex) => {
    const preset = TINY_PRESETS[presetIndex];
    const steps = [];
    const s = (act, data) => steps.push({ act, actName: ACTS[act - 1].label, ...data });

    // Act 1 — bytes
    const sampleBytes = bytesOf('Mía');
    s(1, {
        kind: 'bytes', text: 'One day, Mia',
        explanation: `A model never sees letters. Text is first turned into UTF-8 bytes — numbers from 0 to 255 — so "One day, Mia" becomes ${bytesOf('One day, Mia').length} bytes. Those 256 byte values are the starting vocabulary: any string at all, in any language, can be written with them.`,
    });
    s(1, {
        kind: 'bytes', text: 'Mía', words: pretokenize('One day, Mía went to the park.'),
        explanation: `Plain English letters are one byte each, but "í" takes two (${sampleBytes.slice(1, 3).join(' and ')}), and a Chinese character takes three. Before training, text is also cut into words — each keeping its leading space — so a token can never span two words.`,
    });

    // Act 2 — a corpus small enough to count by eye
    const text = tinyText(preset.words);
    const tiny = trainBPE(text, 256 + TINY_MERGES, { trace: true });
    const tinyTok = makeTokenizer(tiny.merges);
    let segs = preset.words.map(([word, n]) => ({ word, n, ids: bytesOf(word) }));
    const total = segs.reduce((a, w) => a + w.n, 0);
    tiny.merges.forEach((m, k) => {
        const before = segs;
        s(2, {
            kind: 'tiny-count', segs: before, tok: tinyTok, mergeIndex: k, vocab: 256 + k,
            explanation: k === 0
                ? `A corpus of ${total} words: ${preset.words.map(([w, n]) => `"${w}" ${n} times`).join(', ')}. Every word starts as single bytes. Training counts every pair of neighbouring tokens, weighted by how often its word appears. Which pair is most frequent?`
                : `Vocabulary ${256 + k}. Count the pairs again — the words have changed, so the counts have too. Which pair wins this time?`,
        });
        const contributions = before.map(w => ({ word: w.word, n: w.n, times: pairTimes(w.ids, m.a, m.b) })).filter(c => c.times > 0);
        const pairs = pairTally(before);
        segs = before.map(w => ({ ...w, ids: applyMerge(w.ids, m.a, m.b, m.id) }));
        s(2, {
            kind: 'tiny-merge', segs, tok: tinyTok, mergeIndex: k, vocab: 257 + k, merge: m, top: pairs.slice(0, 5), pairs, contributions,
            explanation: `${pairLabel(tinyTok, m)} appears ${m.count} times — ${contributions.map(c => `${c.n} in "${c.word}"${c.times > 1 ? ` ×${c.times}` : ''}`).join(', ')} — more than any other pair, so it becomes token ${m.id}, ${qt(tinyTok.tokenLabel(m.id))}. Every occurrence is replaced, and the vocabulary grows to ${257 + k}.`,
        });
    });

    // Act 3 — the tiny GPT's own training text
    const stats = corpusStats(corpus);
    const full = trainBPE(corpus, FULL_VOCAB, { trace: true });
    const fullTok = makeTokenizer(full.merges);
    s(3, {
        kind: 'scale-intro', stats,
        explanation: `Now the real thing: the ${num(stats.words)} words the tiny GPT was trained on (${num(stats.bytes)} bytes of simple stories). The same loop runs, but the counts are in the tens of thousands, and "." and " the" are the most common words.`,
    });
    full.merges.slice(0, SCALE_MERGES).forEach((m, k) => {
        s(3, {
            kind: 'scale-merge', merge: m, top: m.top, tok: fullTok, mergeIndex: k,
            explanation: `Merge ${k + 1}: ${pairLabel(fullTok, m)}, counted ${num(m.count)} times, becomes ${qt(fullTok.tokenLabel(m.id))}.${k === 2 ? ' A merged token can be merged again: " t" + "he" makes " the", a whole word in three merges.' : k === 0 ? ` The runner-up, ${pairLabel(fullTok, m.top[1])}, had ${num(m.top[1].count)}.` : ''}`,
        });
    });
    const longest = fullTok.vocab.map((b, id) => ({ id, text: fullTok.tokenText(id) })).filter(t => t.text !== null)
        .sort((a, b) => b.text.length - a.text.length || a.id - b.id).slice(0, 10);
    const heldOut = generateStories(40, 7).join('\n');
    const heldWords = wordsIn(heldOut).length;
    const curve = [0, 8, 32, 128, full.merges.length].map(k => {
        const n = makeTokenizer(full.merges.slice(0, k)).encode(heldOut).length;
        return { merges: k, tokens: n, perWord: n / heldWords };
    });
    s(3, {
        kind: 'scale-vocab', longest, curve, merges: full.merges.length,
        explanation: `After ${full.merges.length} merges the vocabulary is ${FULL_VOCAB}: 256 bytes plus ${full.merges.length} learned tokens, many of them whole words like ${qt(longest[0].text)}. On stories the tokenizer never saw, the cost falls from ${curve[0].perWord.toFixed(2)} tokens per word (raw bytes) to ${curve[curve.length - 1].perWord.toFixed(2)}.`,
    });

    // Act 4 — encoding new text replays the merges
    const trail = encodeTrace(ENCODE_WORD, full.merges);
    s(4, {
        kind: 'encode', trail, tok: fullTok, upTo: 0,
        explanation: `Encoding new text uses the merges, never the counts. Start ${qt(ENCODE_WORD)} as ${trail[0].ids.length} bytes, then keep applying the earliest-learned merge that is present.`,
    });
    s(4, {
        kind: 'encode', trail, tok: fullTok, upTo: trail.length - 1,
        explanation: `${trail.length - 1} merges fire, in the order they were learned — merge ${trail[1].rank + 1} first, merge ${trail[trail.length - 1].rank + 1} last — and ${qt(ENCODE_WORD)} ends as ${trail[trail.length - 1].ids.length === 1 ? 'a single token' : `${trail[trail.length - 1].ids.length} tokens`}: id ${trail[trail.length - 1].ids.join(', ')}.`,
    });

    // Act 5 — characters, bytes, words, tokens
    const sampleIds = fullTok.encode(SAMPLE);
    s(5, {
        kind: 'compare', ids: sampleIds, tok: fullTok,
        explanation: `The same sentence four ways: ${[...SAMPLE].length} characters, ${bytesOf(SAMPLE).length} bytes, ${wordsIn(SAMPLE).length} words, ${sampleIds.length} tokens. Tokens sit between bytes and words: common words are one token each, rarer ones like "tree" split into pieces (${fullTok.encode(' tree').map(i => qt(fullTok.tokenLabel(i))).join(' + ')}).`,
    });

    // Act 6 — what tokens cost
    const straw = fullTok.encode(' strawberry');
    s(6, {
        kind: 'strawberry', ids: straw, tok: fullTok,
        explanation: `"strawberry" never appears in the stories, so it falls apart into ${straw.length} pieces: ${straw.map(i => qt(fullTok.tokenLabel(i))).join(' ')}. The model gets ${straw.length} ids, not 10 letters — and big models are no different: GPT-2's 50,257-token vocabulary has " strawberry" as one token, id 41236, so asking it to count the r's means asking about letters it never sees.`,
    });
    const rows = LANGUAGES.map(l => {
        const ids = fullTok.encode(l.text);
        return { ...l, chars: [...l.text].length, bytes: bytesOf(l.text).length, tokens: ids.length, ids };
    });
    s(6, {
        kind: 'languages', rows, tok: fullTok,
        explanation: `The same story sentence in four languages. The tokenizer learned its merges from English, so English packs ${(rows[0].chars / rows[0].tokens).toFixed(1)} characters into each token, Spanish ${(rows[1].chars / rows[1].tokens).toFixed(1)}, and Chinese ${(rows[3].chars / rows[3].tokens).toFixed(2)} — every Chinese character stays as 3 raw bytes. More tokens means more compute, a fuller context window and a higher bill for the same meaning.`,
    });
    return steps;
};

/* ── predict ───────────────────────────────────────────────
   Asked on each count step of the hand-sized corpus: which pair is merged
   next? Every word, its count and its current split are on screen, so the
   answer can be worked out exactly. Two shortcuts are right far more often
   than chance — "a pair from the most frequent word" and "the pair that
   grows a token just made", which also makes the longest token — so the
   wrong options are the rivals that share those features with the winner,
   then the ones closest to it in length, then the most frequent. The winner's slot
   is a hash of its byte values, which nothing on screen correlates with.
   When two pairs tie for the lead the question is skipped: BPE breaks ties
   by byte order, which is not on screen. */
const predictFor = (step, next) => {
    if (step.kind !== 'tiny-count' || !next || next.kind !== 'tiny-merge') return null;
    const { pairs, tok, mergeIndex } = next;
    if (pairs.length < 4 || pairs[0].count === pairs[1].count) return null;
    const label = (p) => pairLabel(tok, p);
    const heaviest = [...step.segs].sort((a, b) => b.n - a.n)[0].ids;
    const features = (p) => [
        heaviest.some((x, i) => i < heaviest.length - 1 && x === p.a && heaviest[i + 1] === p.b),
        p.a >= 256 || p.b >= 256,
    ];
    const want = features(pairs[0]);
    const shared = (p) => features(p).filter((f, i) => f === want[i]).length;
    const size = (p) => tok.vocab[p.a].length + tok.vocab[p.b].length;
    const gap = (p) => Math.abs(size(p) - size(pairs[0]));
    const atLeast = (p) => (size(p) >= size(pairs[0]) ? 1 : 0);
    const wrong = pairs.slice(1).map((p, i) => ({ p, i }))
        .sort((x, y) => shared(y.p) - shared(x.p) || atLeast(y.p) - atLeast(x.p) || gap(x.p) - gap(y.p) || x.i - y.i).slice(0, 3).map(x => x.p);
    const labels = [label(pairs[0]), ...wrong.map(label)];
    if (new Set(labels).size !== 4) return null;
    const slot = (Math.imul(pairs[0].a + 31, 0x9E3779B1) ^ Math.imul(pairs[0].b + 17, 0x85EBCA77) ^ Math.imul(mergeIndex + 3, 0xC2B2AE35)) >>> 30;
    const options = labels.slice(1);
    options.splice(slot, 0, labels[0]);
    const byCount = [pairs[0], ...wrong].sort((x, y) => y.count - x.count);
    return {
        question: `Which pair does merge ${mergeIndex + 1} combine?`,
        options,
        correct: slot,
        because: `Counted over the whole corpus: ${byCount.map(p => `${label(p)} ${p.count}`).join(', ')}. Count a pair once per place it occurs in a word, times that word's count.`,
    };
};

/** The formula for the step on screen, with its live values. */
function formulaFor(step) {
    if (step.kind === 'bytes') return String.raw`${texStr(step.text)} \;\to\; [${bytesOf(step.text).join(',\\ ')}]`;
    if (step.kind === 'tiny-count') return String.raw`\text{count}(a, b) = \sum_{w} n_w \times \#\{(a, b) \text{ next to each other in } w\}`;
    if (step.kind === 'tiny-merge') {
        const { merge, tok, contributions } = step;
        const terms = contributions.map(c => (c.times > 1 ? `${c.n} \\times ${c.times}` : `${c.n}`)).join(' + ');
        return String.raw`\text{count}(${texStr(tok.tokenLabel(merge.a))}, ${texStr(tok.tokenLabel(merge.b))}) = ${terms} = ${merge.count} \;\Rightarrow\; \text{token } ${merge.id} = ${texStr(tok.tokenLabel(merge.id))}`;
    }
    if (step.kind === 'scale-intro') return String.raw`\text{vocabulary} = 256 \text{ bytes} + \text{one token per merge}`;
    if (step.kind === 'scale-merge') {
        const { merge, tok } = step;
        return String.raw`(a, b)^{*} = \arg\max_{(a,b)} \text{count}(a, b) = (${texStr(tok.tokenLabel(merge.a))},\, ${texStr(tok.tokenLabel(merge.b))}),\quad \text{count} = ${merge.count}`;
    }
    if (step.kind === 'scale-vocab') {
        const a = step.curve[0], b = step.curve[step.curve.length - 1];
        return String.raw`|V| = 256 + ${step.merges} = ${256 + step.merges}, \qquad \frac{\text{tokens}}{\text{word}}:\; ${a.perWord.toFixed(2)} \to ${b.perWord.toFixed(2)}`;
    }
    if (step.kind === 'encode') return String.raw`\text{repeat: merge the pair } (a, b) \text{ with the smallest rank}(a, b) \text{ until none applies}`;
    if (step.kind === 'compare') {
        const c = [...SAMPLE].length;
        return String.raw`\frac{${c} \text{ characters}}{${step.ids.length} \text{ tokens}} = ${(c / step.ids.length).toFixed(2)} \text{ characters per token}`;
    }
    if (step.kind === 'strawberry') return String.raw`\text{strawberry} \;\to\; ${step.ids.length} \text{ ids: } [${step.ids.join(',\\ ')}]`;
    const [en, , , zh] = step.rows;
    return String.raw`\frac{\text{tokens(Chinese)}}{\text{tokens(English)}} = \frac{${zh.tokens}}{${en.tokens}} = ${(zh.tokens / en.tokens).toFixed(2)}\times \text{ for the same sentence}`;
}

/* ── the explore lab ── a pure function of its settings ── */
const STORY_COUNTS = [20, 200, 2000, 12000];
function trainOn(stories, vocabSize) {
    const text = stories === 12000 ? storyCorpus() : generateStories(stories, 2026).join('\n') + '\n';
    const { merges } = trainBPE(text, vocabSize);
    return { tok: makeTokenizer(merges), merges, words: wordsIn(text).length };
}
const EXPLORE_PRESETS = [
    { label: 'Story', text: SAMPLE },
    { label: 'strawberry', text: 'How many r letters are in strawberry?' },
    { label: 'Spanish', text: LANGUAGES[1].text },
    { label: 'Chinese', text: LANGUAGES[3].text },
    { label: 'Emoji', text: 'Mia found a ball 🎈 and smiled 😊' },
    { label: 'Code', text: 'for (let i = 0; i < n; i++) sum += a[i];' },
];

/* ── quiz and code ──────────────────────────────────────── */

const quizQuestions = [
    {
        question: 'During BPE training, which pair of tokens is merged at each step?',
        options: [
            'The pair of letters that are closest in the alphabet',
            'The adjacent pair that occurs most often in the training text',
            'A random pair, so the vocabulary stays varied',
            'The pair that makes the longest new token',
        ],
        correct: 1,
        explanation: 'BPE counts every pair of neighbouring tokens across the training text (weighted by how often each word occurs), merges the most frequent pair into a new token, and repeats until the vocabulary is the size it wants.',
    },
    {
        question: 'A tokenizer trained mostly on English text is given the same sentence in Chinese. Why does it need far more tokens?',
        options: [
            'Chinese sentences contain more words, and every word needs its own token',
            'The tokenizer refuses to merge characters from other languages',
            'Tokenizers always split non-English text into single letters',
            'Few merges were learned for Chinese, so many bytes stay separate',
        ],
        correct: 3,
        explanation: 'Merges are learned from frequency. Pairs that never appear in the training text are never merged, so text in an under-represented language falls back to bytes, and each Chinese character is 3 of them in UTF-8: more tokens, more compute and more of the context window for the same meaning.',
    },
    {
        question: 'Why do language models struggle to count the r’s in “strawberry”?',
        options: [
            'The word is too long for the context window',
            'They were never trained on fruit',
            'Counting needs a calculator, which the model does not have',
            'They receive token ids, not individual letters',
        ],
        correct: 3,
        explanation: 'The model only ever sees token ids. Whether “strawberry” is one id or three, the letters inside a token are invisible unless the model has memorised how that token is spelled.',
    },
];

const codeExample = `from collections import Counter

def train_bpe(text, num_merges):
    words = Counter(text.split())
    vocab = {tuple(w): n for w, n in words.items()}   # each word as a tuple of symbols
    merges = []
    for _ in range(num_merges):
        pairs = Counter()
        for word, n in vocab.items():
            for a, b in zip(word, word[1:]):
                pairs[a, b] += n                       # weighted by how often the word occurs
        best = max(pairs, key=pairs.get)               # the most frequent adjacent pair
        merges.append(best)
        merged = {}
        for word, n in vocab.items():
            out, i = [], 0
            while i < len(word):
                if word[i:i + 2] == best:
                    out.append(word[i] + word[i + 1]); i += 2
                else:
                    out.append(word[i]); i += 1
            merged[tuple(out)] = n
        vocab = merged
    return merges

print(train_bpe("low low low lower lowest newer newest wider", 5))
# [('l', 'o'), ('lo', 'w'), ('e', 'r'), ('e', 's'), ('es', 't')]

# A real byte-level BPE tokenizer: GPT-2's 50,257 tokens.
from transformers import AutoTokenizer
tok = AutoTokenizer.from_pretrained("gpt2")
print(tok.tokenize("strawberry"))     # ['st', 'raw', 'berry']
print(tok.encode(" strawberry"))      # [41236] — with its leading space, one token`;

function QuizPanel({ quizState, setQuizState }) {
    const q = quizQuestions[quizState.current];
    if (quizState.complete) {
        return (
            <div className="text-center py-2">
                <div className="text-2xl font-bold text-white mb-1">{quizState.score}/{quizQuestions.length}</div>
                <p className="text-sm text-slate-400 mb-3">{quizState.score === quizQuestions.length ? 'All correct.' : 'Step through the tour once more and try again.'}</p>
                <button onClick={() => setQuizState({ current: 0, selected: null, answered: false, score: 0, complete: false })}
                    className="text-sm px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white">Retake</button>
            </div>
        );
    }
    const answer = (idx) => {
        if (quizState.answered) return;
        setQuizState(s => ({ ...s, selected: idx, answered: true, score: idx === q.correct ? s.score + 1 : s.score }));
    };
    const next = () => {
        if (quizState.current + 1 >= quizQuestions.length) setQuizState(s => ({ ...s, complete: true }));
        else setQuizState(s => ({ ...s, current: s.current + 1, selected: null, answered: false }));
    };
    return (
        <div>
            <p className="text-xs text-slate-500 mb-2">Question {quizState.current + 1} of {quizQuestions.length}</p>
            <p className="text-sm text-slate-200 mb-3 leading-relaxed">{q.question}</p>
            <div className="space-y-2">
                {q.options.map((opt, i) => {
                    let tone = 'border-slate-700 text-slate-300 hover:border-cyan-500';
                    if (quizState.answered) {
                        if (i === q.correct) tone = 'border-green-500 bg-green-500/10 text-green-300';
                        else if (i === quizState.selected) tone = 'border-red-500 bg-red-500/10 text-red-300';
                        else tone = 'border-slate-800 text-slate-500';
                    }
                    return (
                        <button key={opt} onClick={() => answer(i)} disabled={quizState.answered}
                            className={`w-full text-left text-sm px-3 py-2 rounded-lg border transition-colors flex items-start gap-2 ${tone}`}>
                            {quizState.answered && i === q.correct && <CheckCircle className="h-4 w-4 mt-0.5 flex-shrink-0" />}
                            {quizState.answered && i === quizState.selected && i !== q.correct && <XCircle className="h-4 w-4 mt-0.5 flex-shrink-0" />}
                            <span>{opt}</span>
                        </button>
                    );
                })}
            </div>
            {quizState.answered && (
                <div className="mt-3">
                    <p className="text-xs text-slate-400 leading-relaxed mb-3">{q.explanation}</p>
                    <button onClick={next} className="text-sm px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white">
                        {quizState.current + 1 >= quizQuestions.length ? 'See score' : 'Next question'}
                    </button>
                </div>
            )}
        </div>
    );
}

/* ── scenes ─────────────────────────────────────────────── */

function Chip({ text, hot = false, sub, dim = false }) {
    const lead = text.startsWith(' ');
    const body = (lead ? text.slice(1) : text).replace(/\n/g, '↵') || '␣';
    return (
        <span className={`inline-flex flex-col items-center rounded-md border px-1.5 py-0.5 font-mono text-xs leading-tight transition-colors
            ${hot ? 'bg-cyan-500/25 border-cyan-400 text-cyan-50' : dim ? 'bg-slate-900 border-slate-800 text-slate-500' : 'bg-slate-800 border-slate-700 text-slate-100'}`}>
            <span className="whitespace-pre">{lead && <span className="opacity-40">·</span>}{body}</span>
            {sub !== undefined && <span className="text-[9px] opacity-60 tabular-nums">{sub}</span>}
        </span>
    );
}

function PairBars({ top, tok, winner = true }) {
    const max = Math.max(...top.map(p => p.count));
    return (
        <ul className="space-y-1" aria-label="The most frequent pairs">
            {top.map((p, k) => (
                <li key={`${p.a}-${p.b}`} className="grid grid-cols-[7rem_1fr_4.5rem] items-center gap-2 text-xs">
                    <span className={`font-mono text-right truncate ${k === 0 && winner ? 'text-cyan-200 font-semibold' : 'text-slate-400'}`}>{pairLabel(tok, p)}</span>
                    <span className="h-3.5 rounded bg-slate-800 overflow-hidden">
                        <span className="block h-full rounded" style={{ width: `${(100 * p.count) / max}%`, background: k === 0 && winner ? '#22d3ee' : '#475569' }} />
                    </span>
                    <span className="font-mono tabular-nums text-slate-400">{num(p.count)}</span>
                </li>
            ))}
        </ul>
    );
}

function WordTable({ segs, tok, hotId }) {
    return (
        <div className="overflow-x-auto">
            <table className="text-sm">
                <tbody>
                    {segs.map(w => (
                        <tr key={w.word} className="border-t border-slate-800 first:border-t-0">
                            <td className="py-1.5 pr-3 font-mono text-slate-300">{w.word}</td>
                            <td className="py-1.5 pr-4 font-mono text-slate-500 tabular-nums">×{w.n}</td>
                            <td className="py-1.5">
                                <div className="flex flex-wrap gap-1">{w.ids.map((id, i) => <Chip key={i} text={tok.tokenLabel(id)} hot={id === hotId} />)}</div>
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

const tokensOf = (tok, ids) => ids.map(id => ({ id, text: tok.tokenText(id) ?? tok.tokenLabel(id) }));

function VisualizationPanel({ step }) {
    if (step.kind === 'bytes') {
        return (
            <div className="space-y-4">
                <div className="flex flex-wrap gap-1.5">
                    {[...step.text].map((ch, i) => (
                        <div key={i} className="flex flex-col items-center gap-1">
                            <span className="font-mono text-lg text-slate-100">{ch === ' ' ? '␣' : ch}</span>
                            <div className="flex gap-0.5">{bytesOf(ch).map((b, k) => <Chip key={k} text={String(b)} hot={bytesOf(ch).length > 1} />)}</div>
                        </div>
                    ))}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">byte ids <ShapeTag names={['T']} shape={[bytesOf(step.text).length]} /> each in 0 … 255</div>
                {step.words && (
                    <div>
                        <div className="text-xs text-slate-400 mb-1.5">cut into words first — merges never cross these boundaries</div>
                        <div className="flex flex-wrap gap-1">{step.words.map((w, i) => <Chip key={i} text={w} />)}</div>
                    </div>
                )}
            </div>
        );
    }
    if (step.kind === 'tiny-count' || step.kind === 'tiny-merge') {
        const merged = step.kind === 'tiny-merge';
        return (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div>
                    <div className="text-xs text-slate-400 mb-2">vocabulary {step.vocab} · the corpus as tokens</div>
                    <WordTable segs={step.segs} tok={step.tok} hotId={merged ? step.merge.id : null} />
                </div>
                <div>
                    <div className="text-xs text-slate-400 mb-2">{merged ? 'pair counts — the winner becomes a token' : 'pair counts are hidden until you have counted'}</div>
                    {merged ? <PairBars top={step.top} tok={step.tok} /> : (
                        <div className="h-32 rounded-lg border border-dashed border-slate-700 flex items-center justify-center text-xs text-slate-500 px-4 text-center">
                            Count each neighbouring pair: once per place it occurs in a word, times that word&apos;s count.
                        </div>
                    )}
                </div>
            </div>
        );
    }
    if (step.kind === 'scale-intro') {
        const { stats } = step;
        return (
            <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                    {[['stories', '12,000'], ['words', num(stats.words)], ['distinct words', num(stats.distinct)], ['bytes', num(stats.bytes)]].map(([k, v]) => (
                        <div key={k} className="rounded-lg bg-slate-800/70 border border-slate-700/60 py-2">
                            <div className="text-[10px] uppercase tracking-wide text-slate-500">{k}</div>
                            <div className="font-mono text-sm text-slate-100 tabular-nums">{v}</div>
                        </div>
                    ))}
                </div>
                <div>
                    <div className="text-xs text-slate-400 mb-1.5">the most common words</div>
                    <div className="flex flex-wrap gap-1.5">{stats.top.map(([w, n]) => <Chip key={w} text={w} sub={num(n)} />)}</div>
                </div>
            </div>
        );
    }
    if (step.kind === 'scale-merge') {
        return (
            <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-sm text-slate-300">
                    merge {step.mergeIndex + 1}: <Chip text={step.tok.tokenLabel(step.merge.a)} /> + <Chip text={step.tok.tokenLabel(step.merge.b)} /> → <Chip text={step.tok.tokenLabel(step.merge.id)} hot sub={step.merge.id} />
                </div>
                <PairBars top={step.top} tok={step.tok} />
            </div>
        );
    }
    if (step.kind === 'scale-vocab') {
        const max = step.curve[0].perWord;
        return (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div>
                    <div className="text-xs text-slate-400 mb-1.5">the longest tokens learned</div>
                    <div className="flex flex-wrap gap-1.5">{step.longest.map(t => <Chip key={t.id} text={t.text} sub={t.id} />)}</div>
                </div>
                <div>
                    <div className="text-xs text-slate-400 mb-1.5">tokens per word on 40 unseen stories</div>
                    <ul className="space-y-1">
                        {step.curve.map(c => (
                            <li key={c.merges} className="grid grid-cols-[6rem_1fr_3rem] items-center gap-2 text-xs">
                                <span className="text-slate-400 text-right">{c.merges} merges</span>
                                <span className="h-3.5 rounded bg-slate-800 overflow-hidden"><span className="block h-full rounded bg-cyan-500" style={{ width: `${(100 * c.perWord) / max}%` }} /></span>
                                <span className="font-mono tabular-nums text-slate-300">{c.perWord.toFixed(2)}</span>
                            </li>
                        ))}
                    </ul>
                </div>
            </div>
        );
    }
    if (step.kind === 'encode') {
        const shown = step.trail.slice(0, step.upTo + 1);
        return (
            <div className="space-y-2">
                {shown.map((t, i) => (
                    <div key={i} className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] text-slate-500 w-24 flex-shrink-0">{t.rank === null ? 'bytes' : `merge ${t.rank + 1}`}</span>
                        <div className="flex flex-wrap gap-1">{t.ids.map((id, k) => <Chip key={k} text={step.tok.tokenLabel(id)} sub={id} hot={i === shown.length - 1 && i > 0} />)}</div>
                    </div>
                ))}
            </div>
        );
    }
    if (step.kind === 'compare') {
        const rows = [
            ['characters', [...SAMPLE].map((c, i) => <Chip key={i} text={c} />)],
            ['bytes', bytesOf(SAMPLE).map((b, i) => <Chip key={i} text={String(b)} />)],
            ['words', wordsIn(SAMPLE).map((w, i) => <Chip key={i} text={w} />)],
        ];
        return (
            <div className="space-y-3">
                {rows.map(([name, chips]) => (
                    <div key={name}>
                        <div className="text-xs text-slate-400 mb-1">{name} · {chips.length}</div>
                        <div className="flex flex-wrap gap-0.5">{chips}</div>
                    </div>
                ))}
                <div>
                    <div className="flex items-center gap-2 text-xs text-slate-400 mb-1">BPE tokens <ShapeTag names={['T']} shape={[step.ids.length]} /></div>
                    <TokenStrip tokens={tokensOf(step.tok, step.ids)} size="sm" />
                </div>
            </div>
        );
    }
    if (step.kind === 'strawberry') {
        return (
            <div className="space-y-3">
                <div className="flex flex-wrap gap-1.5">{[...'strawberry'].map((c, i) => <Chip key={i} text={c} hot={c === 'r'} />)}</div>
                <div className="text-xs text-slate-400">what you see: 10 letters, three of them r</div>
                <TokenStrip tokens={tokensOf(step.tok, step.ids)} />
                <div className="flex items-center gap-2 text-xs text-slate-400">what the model sees <ShapeTag names={['T']} shape={[step.ids.length]} /></div>
            </div>
        );
    }
    const max = Math.max(...step.rows.map(r => r.tokens));
    return (
        <div className="space-y-2">
            {step.rows.map(r => (
                <div key={r.name} className="grid grid-cols-[5rem_1fr_7rem] items-center gap-2 text-xs">
                    <span className="text-slate-300">{r.name}</span>
                    <span className="h-4 rounded bg-slate-800 overflow-hidden"><span className="block h-full rounded bg-cyan-500" style={{ width: `${(100 * r.tokens) / max}%` }} /></span>
                    <span className="font-mono tabular-nums text-slate-300">{r.tokens} tokens</span>
                </div>
            ))}
            <div className="overflow-x-auto pt-2">
                <table className="text-xs font-mono tabular-nums w-full">
                    <thead><tr className="text-slate-500 text-left"><th className="font-normal pr-3">language</th><th className="font-normal pr-3">characters</th><th className="font-normal pr-3">bytes</th><th className="font-normal pr-3">tokens</th><th className="font-normal">chars / token</th></tr></thead>
                    <tbody>
                        {step.rows.map(r => (
                            <tr key={r.name} className="border-t border-slate-800 text-slate-200">
                                <td className="py-1 pr-3">{r.name}</td><td className="pr-3">{r.chars}</td><td className="pr-3">{r.bytes}</td><td className="pr-3">{r.tokens}</td><td>{(r.chars / r.tokens).toFixed(2)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}

/* ── explore ────────────────────────────────────────────── */

function Explore() {
    const [stories, setStories] = useState(12000);
    const [vocab, setVocab] = useState(FULL_VOCAB);
    const [text, setText] = useState(EXPLORE_PRESETS[1].text);
    const trained = useMemo(() => trainOn(stories, vocab), [stories, vocab]);
    const bytesTok = useMemo(() => makeTokenizer([]), []);
    const ids = useMemo(() => trained.tok.encode(text), [trained, text]);
    const chars = [...text].length, bytes = bytesOf(text).length, words = wordsIn(text).length;
    const roundTrip = trained.tok.decode(ids) === text;
    const asBytes = bytesTok.encode(text).length;
    const recent = trained.merges.slice(-10).reverse();
    const isModel = stories === 12000 && vocab === FULL_VOCAB;

    const notes = [];
    if (vocab === 256) notes.push(`No merges: every byte is its own token, so this text costs ${ids.length} tokens. A model reading bytes needs ${chars ? (ids.length / Math.max(1, words)).toFixed(1) : 0} steps per word, and its context window holds that much less text.`);
    if (stories <= 20 && vocab > 256) notes.push(`Trained on only ${stories} stories (${num(trained.words)} words), the tokenizer runs out of pairs that occur twice after ${trained.merges.length} merges, and the ones it learns are tuned to those few stories — the names and objects in them.`);
    if (text && ids.length > 1.5 * Math.max(1, words) && vocab > 256 && /[^\x00-\x7F]/.test(text)) notes.push(`This text uses characters the training stories never contained, so they stay as raw UTF-8 bytes: ${ids.length} tokens for ${chars} characters.`);

    return (
        <div className="space-y-4">
            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-white">Train a tokenizer</h3>
                    <SourceChip kind="live">Trained in your browser · {trained.merges.length} merges</SourceChip>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                        <span className="block text-sm font-medium text-slate-300 mb-1">Training text</span>
                        <div className="flex flex-wrap gap-1.5">
                            {STORY_COUNTS.map(n => (
                                <button key={n} onClick={() => setStories(n)} aria-pressed={stories === n}
                                    className={`text-xs px-2.5 py-1 rounded-lg border ${stories === n ? 'border-cyan-400 bg-cyan-500/15 text-cyan-100' : 'border-slate-700 text-slate-400 hover:border-cyan-500'}`}>{num(n)} stories</button>
                            ))}
                        </div>
                    </div>
                    <ParamSlider label="Vocabulary size" value={vocab} onChange={setVocab} min={256} max={FULL_VOCAB} step={8} accent="cyan"
                        hint={isModel ? 'Exactly the tiny GPT’s tokenizer' : `256 bytes + ${vocab - 256} merges`} />
                </div>
                <div>
                    <div className="text-xs text-slate-400 mb-1.5">most recent merges</div>
                    <div className="flex flex-wrap gap-1">{recent.length ? recent.map(m => <Chip key={m.id} text={trained.tok.tokenLabel(m.id)} sub={m.id} />) : <span className="text-xs text-slate-500">none — bytes only</span>}</div>
                </div>
            </div>

            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-3">
                <h3 className="text-sm font-semibold text-white">Tokenize your own text</h3>
                <textarea value={text} onChange={e => setText(e.target.value.slice(0, 300))} rows={2} aria-label="Text to tokenize"
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-cyan-500" />
                <div className="flex flex-wrap gap-1.5">
                    {EXPLORE_PRESETS.map(p => (
                        <button key={p.label} onClick={() => setText(p.text)} className="text-xs px-2.5 py-1 rounded-lg border border-slate-700 text-slate-300 hover:border-cyan-500">{p.label}</button>
                    ))}
                </div>
                {ids.length > 0 && <TokenStrip tokens={tokensOf(trained.tok, ids)} size="sm" />}
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center">
                    {[['characters', chars], ['bytes', bytes], ['words', words], ['tokens', ids.length], ['chars/token', ids.length ? (chars / ids.length).toFixed(2) : '—'], ['bytes only', asBytes]].map(([k, v]) => (
                        <div key={k} className="rounded-lg bg-slate-800/70 border border-slate-700/60 py-1.5">
                            <div className="text-[10px] uppercase tracking-wide text-slate-500">{k}</div>
                            <div className="font-mono text-sm text-slate-100 tabular-nums">{v}</div>
                        </div>
                    ))}
                </div>
                <p className="text-[11px] text-slate-500">decode(encode(text)) {roundTrip ? 'gives back exactly the text you typed' : 'differs from the input'} — byte-level BPE can encode any string with no unknown token.</p>
            </div>

            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-slate-400 mr-1">Break it:</span>
                    <button onClick={() => { setStories(12000); setVocab(256); }} className="text-xs px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:border-cyan-500">No merges at all</button>
                    <button onClick={() => { setStories(20); setVocab(FULL_VOCAB); }} className="text-xs px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:border-cyan-500">Train on 20 stories</button>
                    <button onClick={() => { setStories(12000); setVocab(FULL_VOCAB); setText(LANGUAGES[3].text); }} className="text-xs px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:border-cyan-500">Text it never saw</button>
                    <button onClick={() => { setStories(12000); setVocab(FULL_VOCAB); setText(SAMPLE); }}
                        className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-emerald-700/60 text-emerald-300 hover:border-emerald-500">
                        <Wrench className="h-3.5 w-3.5" />Repair
                    </button>
                </div>
                {notes.map(n => <BreakNote key={n}>{n}</BreakNote>)}
            </div>
        </div>
    );
}

/* ── page ──────────────────────────────────────────────── */

export default function TokenizationPage() {
    const [corpus, setCorpus] = useState(null);
    const [mode, setMode] = useState('guided');
    const [presetIndex, setPresetIndex] = useState(0);
    const [quizState, setQuizState] = useState({ current: 0, selected: null, answered: false, score: 0, complete: false });

    // The corpus is generated and trained on in the browser, after the first paint.
    useEffect(() => { setCorpus(storyCorpus()); }, []);
    const stepHistory = useMemo(() => (corpus ? generateSteps(corpus, presetIndex) : []), [corpus, presetIndex]);
    const play = useStepPlayback(stepHistory, 1700);
    const predict = usePredict(stepHistory, play.current, predictFor, play.pause);
    const step = play.step;

    return (
        <div className="min-h-screen bg-slate-950">
            <div className="bg-gradient-to-r from-cyan-500 to-sky-600 text-white">
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
                    <Link href="/language-models" className="inline-flex items-center gap-2 text-white/80 hover:text-white mb-5 text-sm">
                        <ArrowLeft className="h-4 w-4" /> Back to Language Models
                    </Link>
                    <h1 className="text-3xl sm:text-4xl font-bold mb-2">Tokenization</h1>
                    <p className="text-cyan-50 max-w-3xl">
                        Models see token ids, not letters. Train a byte-pair tokenizer live — count pairs, merge the most frequent, repeat — and watch it become the exact tokenizer a small GPT reads with.
                    </p>
                    <div className="flex flex-wrap items-center gap-2 mt-4 text-xs">
                        <span className="text-white/70">Builds on</span>
                        <Link href="/under-the-hood/unicode-and-utf-8" className="px-2.5 py-1 rounded-full bg-white/15 hover:bg-white/25 text-white">Unicode and UTF-8</Link>
                    </div>
                </div>
            </div>

            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-4 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <ModeTabs modes={[['guided', 'Guided tour', Compass], ['explore', 'Explore', MousePointer2]]} mode={mode}
                            setMode={(m) => { setMode(m); play.setIsPlaying(false); }} />
                        <SourceChip kind="live">BPE trained in your browser on the tiny GPT&apos;s 12,000 stories</SourceChip>
                    </div>

                    {mode === 'explore' ? <Explore /> : !step ? (
                        <LoadingCard text="Generating 12,000 stories and counting their byte pairs…" />
                    ) : (
                        <>
                            <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs text-slate-500 mr-1">Hand-sized corpus:</span>
                                {TINY_PRESETS.map((p, k) => (
                                    <button key={p.label} onClick={() => { setPresetIndex(k); play.setIsPlaying(false); }} aria-pressed={presetIndex === k}
                                        className={`text-xs px-2.5 py-1 rounded-lg border ${presetIndex === k ? 'border-cyan-400 bg-cyan-500/15 text-cyan-100' : 'border-slate-700 text-slate-400 hover:border-cyan-500'}`}>{p.label}</button>
                                ))}
                            </div>
                            <GuidedPlayer acts={ACTS} steps={stepHistory} play={play} predict={predict} accent="cyan">
                                <VisualizationPanel step={step} />
                            </GuidedPlayer>
                            {predict.prompt && <PredictPrompt predict={predict} accent="cyan" />}
                            <ExplanationBox text={step.explanation} predict={predict} accent="cyan" />
                            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-6 text-slate-100 text-sm sm:text-base">
                                <Tex block>{formulaFor(step)}</Tex>
                            </div>
                        </>
                    )}

                    <InCode title="BPE training, and GPT-2's real tokenizer" code={codeExample} />
                </div>

                <aside className="space-y-4">
                    <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-5">
                        <h2 className="text-sm font-semibold text-white mb-3">BPE in four lines</h2>
                        <ol className="space-y-2 text-sm text-slate-400 list-decimal list-inside">
                            <li><span className="text-slate-200">Start</span> with the 256 byte values.</li>
                            <li><span className="text-slate-200">Count</span> every pair of neighbouring tokens.</li>
                            <li><span className="text-slate-200">Merge</span> the most frequent pair into a new token.</li>
                            <li><span className="text-slate-200">Repeat</span> until the vocabulary is big enough.</li>
                        </ol>
                        <p className="text-xs text-slate-500 mt-3">Encoding replays the merges in the order they were learned. GPT-2 stops at 50,257 tokens; the tiny GPT at 640.</p>
                    </div>

                    <Misconception claim="A language model reads text letter by letter.">
                        <p>It reads token ids. The tiny GPT gets &ldquo;strawberry&rdquo; as 8 pieces, its r&apos;s buried inside &ldquo;r&rdquo;, &ldquo;er&rdquo; and &ldquo;ry&rdquo;; GPT-2 gets &ldquo; strawberry&rdquo; as the single id 41236 — no letters at all.</p>
                        <p>Measured over 1,000 stories it never trained on, the tiny GPT&apos;s tokenizer packs 3.77 characters into each token. The same story sentence in Chinese gets 0.33, because each character falls back to its 3 raw bytes.</p>
                    </Misconception>

                    <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-5">
                        <h2 className="text-sm font-semibold text-white mb-3">Check yourself</h2>
                        <QuizPanel quizState={quizState} setQuizState={setQuizState} />
                    </div>
                </aside>
            </div>
        </div>
    );
}
