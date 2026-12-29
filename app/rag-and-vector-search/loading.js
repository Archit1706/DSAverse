"use client";
import { useEffect, useState } from 'react';

/* A query scanning a column of documents, the closest ones lighting up as
   they enter the top 3 — the search every page in this section is about. */
const SCORES = [0.12, 0.48, 0.07, 0.71, 0.33, 0.64, 0.19, 0.55];

export default function RagLoading() {
    const [n, setN] = useState(0);

    useEffect(() => {
        const id = setInterval(() => setN(k => (k >= SCORES.length ? 0 : k + 1)), 360);
        return () => clearInterval(id);
    }, []);

    const seen = SCORES.slice(0, n);
    const top = new Set(seen.map((s, i) => [s, i]).sort((a, b) => b[0] - a[0]).slice(0, 3).map(([, i]) => i));

    return (
        <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center gap-8 px-4">
            <div className="bg-gradient-to-r from-pink-500 to-fuchsia-600 rounded-2xl px-8 py-6 text-center shadow-xl">
                <p className="text-pink-100 text-sm font-semibold tracking-widest uppercase mb-1">RAG and Vector Search</p>
                <p className="text-white text-2xl font-bold">Finding the nearest neighbours…</p>
            </div>

            <div className="grid grid-cols-4 gap-1.5 w-full max-w-xs">
                {SCORES.map((s, i) => (
                    <div key={i}
                        className={`h-10 rounded-md border flex items-center justify-center font-mono text-xs transition-colors ${i >= n
                            ? 'bg-slate-900 border-slate-800 text-slate-700'
                            : top.has(i) ? 'bg-pink-500/25 border-pink-400 text-pink-100' : 'bg-slate-800 border-slate-700 text-slate-400'}`}>
                        {i < n ? s.toFixed(2) : '·'}
                    </div>
                ))}
            </div>

            <div className="flex gap-1.5">
                {Array.from({ length: 4 }).map((_, k) => (
                    <div key={k} className="w-2 h-2 rounded-full bg-pink-500 animate-bounce" style={{ animationDelay: `${k * 0.15}s` }} />
                ))}
            </div>
        </div>
    );
}
