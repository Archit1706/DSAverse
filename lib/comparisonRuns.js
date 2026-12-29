/* The measurements shown on /compare/<slug>. Every figure comes from running
   both sides on the same seeded inputs at build time, so the pages quote
   results instead of folklore. Each run returns { setup, head, rows, reading }. */
import { mulberry32 } from './random.js';
import { randomGrid, search } from './visualizers/gridSearch.js';

const fmt = (v) => (Math.abs(v) >= 100 || Number.isInteger(v) ? Math.round(v).toLocaleString('en-US') : v.toFixed(1));
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const shuffled = (n, rand) => {
    const a = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
};

/* ── BFS and DFS ── */
export function traverse(adj, start, goal, kind) {
    const parent = new Map([[start, null]]);
    const frontier = [start];
    const done = new Set();
    let peak = 1;
    while (frontier.length) {
        const cur = kind === 'bfs' ? frontier.shift() : frontier.pop();
        if (done.has(cur)) continue;
        done.add(cur);
        if (cur === goal) {
            let length = 0;
            for (let p = parent.get(cur); p !== null; p = parent.get(p)) length++;
            return { length, visited: done.size, peak };
        }
        for (const n of adj(cur)) {
            if (done.has(n) || (kind === 'bfs' && parent.has(n))) continue;
            parent.set(n, cur);
            frontier.push(n);
        }
        peak = Math.max(peak, frontier.length);
    }
    return null;
}
function bfsDfs() {
    const rand = mulberry32(11);
    const all = { bfs: [], dfs: [] };
    for (let t = 0; t < 200; t++) {
        const g = randomGrid(rand, 20, 20, 0.25, 0);
        const adj = (i) => [i - 20, i % 20 < 19 ? i + 1 : -1, i + 20, i % 20 ? i - 1 : -1].filter((j) => j >= 0 && j < 400 && g.cost[j] !== Infinity);
        for (const k of ['bfs', 'dfs']) all[k].push(traverse(adj, g.start, g.goal, k));
    }
    const avg = (k, f) => mean(all[k].map((r) => r[f]));
    const optimal = all.dfs.filter((r, i) => r.length === all.bfs[i].length).length;
    return {
        setup: 'Averages over 200 random 20 × 20 mazes with a quarter of the cells walled off. Both searches start and stop at the same cells.',
        head: ['', 'BFS', 'DFS'],
        rows: [['Path length found', 'length'], ['Cells visited', 'visited'], ['Most cells waiting at once', 'peak']].map(([l, f]) => [l, fmt(avg('bfs', f)), fmt(avg('dfs', f))]),
        reading: `DFS found a shortest path in ${optimal || "none"} of the 200 mazes; its routes were ${(avg('dfs', 'length') / avg('bfs', 'length')).toFixed(1)} times as long on average.`,
    };
}

/* ── Quick sort and merge sort ── */
export function quickSort(input, pivot, rand) {
    const a = [...input];
    let comparisons = 0, depth = 0;
    const stack = [[0, a.length - 1, 1]];
    while (stack.length) {
        const [lo, hi, d] = stack.pop();
        if (lo >= hi) continue;
        depth = Math.max(depth, d);
        if (pivot === 'random') { const p = lo + Math.floor(rand() * (hi - lo + 1)); [a[p], a[hi]] = [a[hi], a[p]]; }
        let i = lo;
        for (let j = lo; j < hi; j++) { comparisons++; if (a[j] < a[hi]) { [a[i], a[j]] = [a[j], a[i]]; i++; } }
        [a[i], a[hi]] = [a[hi], a[i]];
        stack.push([lo, i - 1, d + 1], [i + 1, hi, d + 1]);
    }
    return { sorted: a, comparisons, depth };
}
export function mergeSort(input) {
    let comparisons = 0;
    const go = (a) => {
        if (a.length < 2) return a;
        const m = a.length >> 1, l = go(a.slice(0, m)), r = go(a.slice(m)), out = [];
        let i = 0, j = 0;
        while (i < l.length && j < r.length) { comparisons++; out.push(l[i] <= r[j] ? l[i++] : r[j++]); }
        return [...out, ...l.slice(i), ...r.slice(j)];
    };
    return { sorted: go(input), comparisons };
}
function quickMerge() {
    const rand = mulberry32(7);
    const n = 1000, random = Array.from({ length: 50 }, () => shuffled(n, rand)), sorted = Array.from({ length: n }, (_, i) => i);
    const row = (label, inputs) => [label,
        fmt(mean(inputs.map((a) => quickSort(a, 'last', rand).comparisons))),
        fmt(mean(inputs.map((a) => quickSort(a, 'random', rand).comparisons))),
        fmt(mean(inputs.map((a) => mergeSort(a).comparisons)))];
    const bad = quickSort(sorted, 'last', rand);
    return {
        setup: `Comparisons made while sorting ${fmt(n)} numbers. Random input is averaged over 50 shuffles.`,
        head: ['Input', 'Quick sort, last pivot', 'Quick sort, random pivot', 'Merge sort'],
        rows: [row('Random order', random), row('Already sorted', [sorted])],
        reading: `Merge sort compares least, and sorted input makes it faster still. Quick sort with a fixed last pivot collapses on sorted input to ${fmt(bad.comparisons)} comparisons and recursion ${bad.depth} levels deep; picking the pivot at random removes the problem.`,
    };
}

/* ── Dijkstra and A* ── */
function dijkstraAstar() {
    const rand = mulberry32(23);
    const all = { dijkstra: [], astar: [], greedy: [] };
    for (let t = 0; t < 100; t++) { const g = randomGrid(rand, 20, 30, 0.22, 0.15); for (const k in all) all[k].push(search(g, k)); }
    const avg = (k, f) => fmt(mean(all[k].map((r) => r[f])));
    const same = all.astar.filter((r, i) => r.cost === all.dijkstra[i].cost).length;
    const saved = 1 - mean(all.astar.map((r) => r.expanded)) / mean(all.dijkstra.map((r) => r.expanded));
    return {
        setup: 'Averages over 100 random 20 × 30 maps with walls and slow, muddy cells. Greedy best-first search, which looks only at the heuristic, is included for contrast.',
        head: ['', 'Dijkstra', 'A*', 'Greedy'],
        rows: [['Cells expanded', ...['dijkstra', 'astar', 'greedy'].map((k) => avg(k, 'expanded'))], ['Cost of the route found', ...['dijkstra', 'astar', 'greedy'].map((k) => avg(k, 'cost'))]],
        reading: `A* found a route of the same cost as Dijkstra on all ${same} maps while expanding ${Math.round(100 * saved)}% fewer cells. Greedy expanded the fewest, and paid for it with dearer routes.`,
    };
}

/* ── Array and linked list ── */
function arrayList() {
    const n = 1000, mid = n / 2;
    // Array inserts shift every later element; list operations follow pointers from the head.
    const shifts = (at) => { const a = Array.from({ length: n + 1 }, (_, i) => i); let c = 0; for (let i = n; i > at; i--) { a[i] = a[i - 1]; c++; } return c; };
    const hops = (to) => { let node = null; for (let i = 0; i < n; i++) node = { next: node }; let c = 0; while (c < to) { node = node.next; c++; } return c; };
    return {
        setup: `Elements touched on a list of ${fmt(n)} items: elements shifted for the array, pointers followed for a singly linked list with a head and a tail pointer.`,
        head: ['Operation', 'Array', 'Linked list'],
        rows: [
            [`Read item ${mid}`, '1 read', `${fmt(hops(mid))} hops`],
            ['Insert at the front', `${fmt(shifts(0))} shifts`, '1 link'],
            [`Insert in the middle`, `${fmt(shifts(mid))} shifts`, `${fmt(hops(mid - 1))} hops, then 1 link`],
            ['Append at the end', '1 write', '1 link'],
        ],
        reading: 'The middle insert is the surprise. The list has nothing to shift, but it must first walk to the spot, so both are O(n). The list only wins when you already hold the node.',
    };
}

/* ── Prim and Kruskal ── */
export function randomGraph(n, extra, rand) {
    const edges = [], seen = new Set();
    const add = (u, v) => { const k = Math.min(u, v) * n + Math.max(u, v); if (u === v || seen.has(k)) return; seen.add(k); edges.push([u, v, 1 + Math.floor(rand() * 1000)]); };
    for (let v = 1; v < n; v++) add(v, Math.floor(rand() * v));
    const target = Math.min(n - 1 + extra, (n * (n - 1)) / 2);
    while (edges.length < target) add(Math.floor(rand() * n), Math.floor(rand() * n));
    return edges;
}
export function prim(n, edges) {
    const adj = Array.from({ length: n }, () => []);
    for (const [u, v, w] of edges) { adj[u].push([v, w]); adj[v].push([u, w]); }
    const best = Array(n).fill(Infinity), used = Array(n).fill(false);
    best[0] = 0;
    let weight = 0, scans = 0;
    for (let k = 0; k < n; k++) {
        let u = -1;
        for (let i = 0; i < n; i++) { scans++; if (!used[i] && (u < 0 || best[i] < best[u])) u = i; }
        used[u] = true;
        weight += best[u];
        for (const [v, w] of adj[u]) { scans++; if (!used[v] && w < best[v]) best[v] = w; }
    }
    return { weight, work: scans };
}
export function kruskal(n, edges) {
    let work = 0;
    const sorted = [...edges].sort((a, b) => { work++; return a[2] - b[2]; });
    const parent = Array.from({ length: n }, (_, i) => i);
    const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; work++; } return x; };
    let weight = 0, picked = 0;
    for (const [u, v, w] of sorted) {
        if (picked === n - 1) break;
        work++;
        const a = find(u), b = find(v);
        if (a !== b) { parent[a] = b; weight += w; picked++; }
    }
    return { weight, work };
}
function primKruskal() {
    const rand = mulberry32(5), n = 200;
    const row = (label, extra) => {
        const e = randomGraph(n, extra, rand), p = prim(n, e), k = kruskal(n, e);
        return [`${label} (${fmt(e.length)} edges)`, fmt(p.work), fmt(k.work), p.weight === k.weight ? `Both ${fmt(p.weight)}` : 'Differ'];
    };
    return {
        setup: `Basic steps on graphs with ${n} vertices: cells scanned for the array version of Prim, comparisons and union-find steps for Kruskal.`,
        head: ['Graph', 'Prim', 'Kruskal', 'Tree weight'],
        rows: [row('Sparse', 200), row('Medium', 3000), row('Complete', 1e6)],
        reading: 'Both always reach the same total weight. Kruskal wins while edges are few, because sorting them is cheap. As the graph fills in, sorting dominates and Prim pulls ahead.',
    };
}

/* ── TCP and UDP ── */
function tcpUdp() {
    const rand = mulberry32(3), n = 1000;
    const row = (loss) => {
        let sent = 0, udp = 0, stalls = 0;
        for (let i = 0; i < n; i++) {
            if (rand() >= loss) udp++;
            let tries = 1;
            while (rand() < loss) tries++;
            sent += tries;
            if (tries > 1) stalls++;
        }
        return [`${loss * 100}%`, `${fmt(udp)} of ${fmt(n)}`, `${fmt(n)} of ${fmt(n)}`, fmt(sent - n), fmt(stalls)];
    };
    return {
        setup: `A simulation of ${fmt(n)} packets over a link that drops packets at random. The TCP side resends each lost packet until it arrives; the UDP side never resends. Handshakes, congestion control and lost acknowledgements are left out.`,
        head: ['Packet loss', 'UDP delivered', 'TCP delivered', 'TCP resends', 'Packets that held up later ones'],
        rows: [row(0.01), row(0.05), row(0.2)],
        reading: 'The last column is the real cost of TCP for live audio and games. Data arrives in order, so one lost packet makes everything behind it wait at least a round trip.',
    };
}

const RUNS = { 'bfs-dfs': bfsDfs, 'quick-merge': quickMerge, 'dijkstra-astar': dijkstraAstar, 'array-list': arrayList, 'prim-kruskal': primKruskal, 'tcp-udp': tcpUdp };
const cache = new Map();
/** The measurements for a comparison, or null if it has none. */
export function runComparison(id) {
    if (!id) return null;
    if (!cache.has(id)) cache.set(id, RUNS[id]());
    return cache.get(id);
}
