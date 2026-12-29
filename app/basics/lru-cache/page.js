"use client";

import React, { useMemo, useState } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import StepPage, { Choices, Panel } from '@/components/StepPage';
import { PRESETS, generateSteps, parseOps } from '@/lib/visualizers/lruCache';

const quizQuestions = [
    {
        question: 'Why does an LRU cache need a doubly linked list as well as a hash map?',
        options: ['To store values too large for the map', 'To resolve collisions between the keys', 'To keep keys in alphabetical order', 'To track the order of use in O(1)'],
        correct: 3,
        explanation: 'The map finds a node instantly but knows nothing about order. The list keeps the order, and having both prev and next pointers lets a node be unlinked without searching for its neighbour.',
    },
    {
        question: 'A cache of size 2 runs: put A, put B, get A, put C. Which key is evicted?',
        options: ['A, since it was added first', 'B, the least recently used', 'C, because the cache is full', 'None, as there is still room'],
        correct: 1,
        explanation: 'Reading A moved it to the front, leaving B as the least recently used. A first-in-first-out cache would have evicted A instead.',
    },
    {
        question: 'A program loops over 4 keys in order, again and again, with an LRU cache of size 3. What is the hit rate?',
        options: ['Zero: each key goes just before reuse', 'One in four, as one key never fits', 'Half, after the first loop has finished', 'Three in four, matching the cache size'],
        correct: 0,
        explanation: 'By the time a key comes round again, the three keys after it have pushed it out. Play the second preset to see it. This is why databases often use variants that resist scans.',
    },
];

const codeExample = `class Node:
    def __init__(self, key=None, value=None):
        self.key, self.value = key, value
        self.prev = self.next = None

class LRUCache:
    def __init__(self, capacity):
        self.capacity = capacity
        self.nodes = {}                       # key -> node
        self.head, self.tail = Node(), Node()  # sentinels: no edge cases
        self.head.next, self.tail.prev = self.tail, self.head

    def _unlink(self, node):
        node.prev.next, node.next.prev = node.next, node.prev

    def _push_front(self, node):
        node.prev, node.next = self.head, self.head.next
        self.head.next.prev = node
        self.head.next = node

    def get(self, key):
        if key not in self.nodes:
            return -1
        node = self.nodes[key]
        self._unlink(node)
        self._push_front(node)                # reading counts as using
        return node.value

    def put(self, key, value):
        if key in self.nodes:
            self._unlink(self.nodes[key])
        elif len(self.nodes) == self.capacity:
            oldest = self.tail.prev
            self._unlink(oldest)
            del self.nodes[oldest.key]
        node = Node(key, value)
        self.nodes[key] = node
        self._push_front(node)`;

function Cache({ step, ops }) {
    const slots = Array.from({ length: step.capacity }, (_, i) => step.order[i] ?? null);
    return (
        <div>
            <ol className="flex flex-wrap gap-1.5 mb-6" aria-label="Operations">
                {ops.map((op, i) => (
                    <li key={i} className={`font-mono text-xs px-2 py-1 rounded border ${i === step.opIndex ? 'bg-yellow-400 border-yellow-300 text-slate-900' : i < step.opIndex ? 'border-slate-800 text-slate-500' : 'border-slate-700 text-slate-300'}`}>{op}</li>
                ))}
            </ol>
            <div className="flex justify-between text-xs text-slate-400 mb-2"><span>Most recently used</span><span>Evicted next</span></div>
            <div className="flex items-center gap-1 sm:gap-2 min-h-24">
                {slots.map((e, i) => (
                    <React.Fragment key={i}>
                        {i > 0 && <ArrowLeftRight className={`h-4 w-4 flex-shrink-0 ${e ? 'text-slate-500' : 'text-slate-800'}`} />}
                        <div className={`flex-1 min-w-0 h-20 rounded-xl border-2 flex flex-col items-center justify-center transition-colors duration-300 ${!e ? 'border-dashed border-slate-700 text-slate-600' : e.key === step.active ? (step.phase === 'hit' ? 'bg-green-500 border-green-400 text-white' : 'bg-yellow-400 border-yellow-300 text-slate-900') : 'bg-slate-700 border-slate-600 text-slate-100'}`}>
                            {e ? <><span className="font-mono font-bold text-lg">{e.key}</span><span className="font-mono text-xs opacity-80">{e.value}</span></> : <span className="text-xs">empty</span>}
                        </div>
                    </React.Fragment>
                ))}
            </div>
            <p className="mt-3 h-6 text-sm text-red-300">{step.evicted && <>Evicted: <span className="font-mono font-bold">{step.evicted}</span></>}</p>
            <div className="mt-2 grid grid-cols-2 gap-3 text-center">
                <div className="rounded-lg bg-slate-800/60 py-2"><div className="font-mono text-2xl text-green-400">{step.hits}</div><div className="text-xs text-slate-400">hits</div></div>
                <div className="rounded-lg bg-slate-800/60 py-2"><div className="font-mono text-2xl text-red-400">{step.misses}</div><div className="text-xs text-slate-400">misses</div></div>
            </div>
        </div>
    );
}

export default function LRUCachePage() {
    const [preset, setPreset] = useState(0);
    const [custom, setCustom] = useState(null);
    const [text, setText] = useState('');
    const config = custom ?? PRESETS[preset];
    const steps = useMemo(() => generateSteps(config), [config]);
    const parsed = parseOps(text);

    const shuffle = () => {
        const keys = ['A', 'B', 'C', 'D', 'E'];
        const ops = Array.from({ length: 10 }, (_, i) => {
            const k = keys[Math.floor(Math.random() * keys.length)];
            return i < 2 || Math.random() < 0.5 ? `put ${k} ${1 + Math.floor(Math.random() * 9)}` : `get ${k}`;
        });
        setCustom({ capacity: 2 + Math.floor(Math.random() * 3), ops });
    };

    return (
        <StepPage
            accent="blue"
            back={{ href: '/basics', label: 'Basics' }}
            title="LRU Cache Visualizer"
            intro="A least recently used (LRU) cache keeps the items you touched last and throws out the one left alone longest. A hash map and a doubly linked list together make both get and put O(1)."
            facts={['get: O(1)', 'put: O(1)', 'Space: O(capacity)']}
            steps={steps}
            onShuffle={shuffle}
            stage={(step) => <Cache step={step} ops={config.ops} />}
            options={(
                <div className="space-y-3">
                    <Choices label="Example" value={custom ? null : preset} onChange={(i) => { setCustom(null); setPreset(i); }} items={PRESETS.map((p, i) => ({ id: i, name: p.name }))} />
                    <form onSubmit={(e) => { e.preventDefault(); if (parsed.length) setCustom({ capacity: config.capacity, ops: parsed }); }} className="flex flex-wrap gap-2">
                        <input value={text} onChange={(e) => setText(e.target.value)} aria-label="Your own operations, separated by commas" placeholder="Your own: put A 1, get A, put B 2"
                            className="flex-1 min-w-48 bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-blue-500" />
                        <button disabled={!parsed.length} className="px-3 py-1.5 rounded-lg text-sm bg-slate-800 text-slate-200 hover:bg-slate-700 disabled:opacity-40">Run</button>
                        <label className="flex items-center gap-2 text-sm text-slate-400">Capacity
                            <select value={config.capacity} onChange={(e) => setCustom({ ...config, capacity: Number(e.target.value) })} className="bg-slate-800 border border-slate-700 rounded-lg px-2 py-1.5 text-slate-100">
                                {[1, 2, 3, 4, 5].map((c) => <option key={c}>{c}</option>)}
                            </select>
                        </label>
                    </form>
                </div>
            )}
            code={codeExample}
            quiz={quizQuestions}
            notes={(
                <Panel title="Where LRU is used, and where it fails">
                    <p className="text-sm text-slate-300 leading-relaxed">CPU caches, page replacement in operating systems, browsers and key-value stores all use LRU or a cheap approximation of it. It bets that what was used recently will be used again. A long sequential scan breaks that bet: every item is used once, and each one pushes out something useful. In Python, <code className="text-slate-100">functools.lru_cache</code> gives you this structure as a decorator.</p>
                </Panel>
            )}
        />
    );
}
