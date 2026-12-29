/* Growth rates, counted rather than drawn from a formula: each entry runs a real
   algorithm on n items and returns how many basic operations it performed. */

const range = (n) => Array.from({ length: n }, (_, i) => i);

export const GROWTH = [
    {
        id: 'constant', label: 'O(1)', name: 'Read one array element', color: '#34d399',
        count: () => 1,
    },
    {
        id: 'log', label: 'O(log n)', name: 'Binary search, worst case', color: '#38bdf8',
        count: (n) => {
            let lo = 0, hi = n - 1, ops = 0;
            while (lo <= hi) { ops++; lo = ((lo + hi) >> 1) + 1; }
            return ops;
        },
    },
    {
        id: 'linear', label: 'O(n)', name: 'Linear search, worst case', color: '#a78bfa',
        count: (n) => { let ops = 0; for (const v of range(n)) { ops++; if (v === -1) break; } return ops; },
    },
    {
        id: 'linearithmic', label: 'O(n log n)', name: 'Merge sort, items copied', color: '#fbbf24',
        count: (n) => {
            let ops = 0;
            const sort = (a) => {
                if (a.length < 2) return a;
                const mid = a.length >> 1, l = sort(a.slice(0, mid)), r = sort(a.slice(mid)), out = [];
                while (l.length || r.length) { ops++; out.push(!r.length || (l.length && l[0] <= r[0]) ? l.shift() : r.shift()); }
                return out;
            };
            sort(range(n).reverse());
            return ops;
        },
    },
    {
        id: 'quadratic', label: 'O(n²)', name: 'Compare every pair', color: '#fb923c',
        count: (n) => { let ops = 0; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) ops++; return ops; },
    },
    {
        id: 'exponential', label: 'O(2ⁿ)', name: 'List every subset', color: '#f87171',
        // Really enumerated up to 16 items; beyond that the count is 2ⁿ exactly.
        count: (n) => {
            if (n > 16) return 2 ** n;
            let ops = 0;
            const go = (i) => { if (i === n) { ops++; return; } go(i + 1); go(i + 1); };
            go(0);
            return ops;
        },
    },
];

export const SIZES = [1, 2, 4, 8, 16, 32, 64];

/** 12345678 → "12.3 million"; very large counts become a power of ten. */
export function readable(v) {
    if (v < 1e6) return Math.round(v).toLocaleString('en-US');
    if (v < 1e9) return `${(v / 1e6).toFixed(1)} million`;
    if (v < 1e12) return `${(v / 1e9).toFixed(1)} billion`;
    const e = Math.floor(Math.log10(v));
    return `${(v / 10 ** e).toFixed(1)} × 10^${e}`;
}

/** How long that many operations take at a billion a second. */
export function duration(ops) {
    const s = ops / 1e9;
    if (s < 1e-6) return `${Math.max(1, Math.round(s * 1e9))} ns`;
    if (s < 1e-3) return `${(s * 1e6).toFixed(1)} µs`;
    if (s < 1) return `${(s * 1e3).toFixed(1)} ms`;
    if (s < 60) return `${s.toFixed(1)} seconds`;
    if (s < 86400) return `${(s / 3600).toFixed(1)} hours`;
    if (s < 86400 * 365) return `${Math.round(s / 86400)} days`;
    return `${Math.round(s / (86400 * 365)).toLocaleString('en-US')} years`;
}

export function generateSteps() {
    let prev = null;
    return SIZES.map((n) => {
        const counts = Object.fromEntries(GROWTH.map((g) => [g.id, g.count(n)]));
        let explanation;
        if (n === 1) explanation = 'With one item every approach is instant. Big-O says nothing useful here: it describes how the work grows, so keep doubling n and watch which bars move.';
        else {
            explanation = `n doubled to ${n}. Binary search needed ${counts.log - prev.log} more step (${counts.log} in total), linear search doubled to ${readable(counts.linear)}, and comparing every pair went from ${readable(prev.quadratic)} to ${readable(counts.quadratic)}.`;
            if (n >= 32) explanation += ` Listing every subset now takes ${readable(counts.exponential)} operations: ${duration(counts.exponential)} at a billion a second.`;
            else if (n >= 8) explanation += ` Subsets were squared, from ${readable(prev.exponential)} to ${readable(counts.exponential)}.`;
        }
        prev = counts;
        return { n, counts, explanation };
    });
}
