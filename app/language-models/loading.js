"use client";
import { useEffect, useState } from 'react';

/* A sentence appearing one token at a time, each chip lit as it is
   "predicted" — the loop every page in this section is about. */
const TOKENS = ['One', ' day', ',', ' Mia', ' found', ' a', ' red', ' kite', '.'];

export default function LanguageModelsLoading() {
    const [n, setN] = useState(1);

    useEffect(() => {
        const id = setInterval(() => setN(k => (k >= TOKENS.length ? 1 : k + 1)), 380);
        return () => clearInterval(id);
    }, []);

    return (
        <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center gap-8 px-4">
            <div className="bg-gradient-to-r from-cyan-500 to-sky-600 rounded-2xl px-8 py-6 text-center shadow-xl">
                <p className="text-cyan-100 text-sm font-semibold tracking-widest uppercase mb-1">Language Models</p>
                <p className="text-white text-2xl font-bold">Predicting the next token…</p>
            </div>

            <div className="flex flex-wrap justify-center gap-1.5 max-w-md min-h-[40px]">
                {TOKENS.slice(0, n).map((t, i) => (
                    <span key={i}
                        className={`font-mono text-sm px-2 py-1 rounded-md border transition-colors ${i === n - 1
                            ? 'bg-cyan-500/25 border-cyan-400 text-cyan-100'
                            : 'bg-slate-800 border-slate-700 text-slate-200'}`}>
                        {t.startsWith(' ') && <span className="opacity-40">·</span>}{t.trim()}
                    </span>
                ))}
            </div>

            <div className="flex gap-1.5">
                {Array.from({ length: 4 }).map((_, k) => (
                    <div key={k} className="w-2 h-2 rounded-full bg-cyan-500 animate-bounce" style={{ animationDelay: `${k * 0.15}s` }} />
                ))}
            </div>
        </div>
    );
}
