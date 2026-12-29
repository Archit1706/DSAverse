/**
 * Property test for the predict-the-next-step prompts.
 *
 * Slices the REAL generateSteps/predictFor out of each page's source, runs them
 * over a few hundred random inputs, and checks every prompt against ground
 * truth computed independently here — plus against what the next step in the
 * real step stream actually does.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.argv[2] ?? process.cwd();
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');

/* ── Source slicing ───────────────────────────────────────────────────────── */

/** Brace-match from the first `{` at or after `from`, aware of comments,
 *  quotes and template literals (so `${...}` and `'{'` cannot miscount). */
function sliceBraces(src, from) {
    let i = src.indexOf('{', from);
    if (i < 0) throw new Error('no { after marker');
    const start = i;
    let depth = 0;
    const tmplStack = [];
    while (i < src.length) {
        const c = src[i], d = src[i + 1];
        if (c === '/' && d === '/') { i = src.indexOf('\n', i); if (i < 0) break; continue; }
        if (c === '/' && d === '*') { i = src.indexOf('*/', i) + 2; continue; }
        if (c === "'" || c === '"') {
            const q = c; i++;
            while (i < src.length && src[i] !== q) i += src[i] === '\\' ? 2 : 1;
            i++; continue;
        }
        if (c === '`') {
            i++;
            while (i < src.length) {
                if (src[i] === '\\') { i += 2; continue; }
                if (src[i] === '`') { i++; break; }
                if (src[i] === '$' && src[i + 1] === '{') { tmplStack.push(depth); depth++; i += 2; break; }
                i++;
            }
            continue;
        }
        if (c === '{') { depth++; i++; continue; }
        if (c === '}') {
            depth--;
            i++;
            if (tmplStack.length && depth === tmplStack[tmplStack.length - 1]) {
                // back inside the template literal that opened this ${ }
                tmplStack.pop();
                while (i < src.length) {
                    if (src[i] === '\\') { i += 2; continue; }
                    if (src[i] === '`') { i++; break; }
                    if (src[i] === '$' && src[i + 1] === '{') { tmplStack.push(depth); depth++; i += 2; break; }
                    i++;
                }
                continue;
            }
            if (depth === 0) return src.slice(start, i);
            continue;
        }
        i++;
    }
    throw new Error('unbalanced braces');
}

/** Extract a named top-level `function name(args) {...}` as a callable. */
function fn(src, name, extraScope = '') {
    const m = new RegExp(`function\\s+${name}\\s*\\(([^)]*)\\)`).exec(src);
    if (!m) throw new Error(`function ${name} not found`);
    const body = sliceBraces(src, m.index + m[0].length);
    return { args: m[1], body, decl: `function ${name}(${m[1]}) ${body}`, extraScope };
}

/** Extract `const name = (args) => {...}` as a declaration string. */
function arrow(src, name) {
    const m = new RegExp(`const\\s+${name}\\s*=\\s*\\(([^)]*)\\)\\s*=>`).exec(src);
    if (!m) throw new Error(`arrow ${name} not found`);
    const body = sliceBraces(src, m.index + m[0].length);
    return `const ${name} = (${m[1]}) => ${body};`;
}

/** Build a module from declaration strings and return the named exports. */
function build(decls, names) {
    const code = `${decls.join('\n')}\nreturn { ${names.join(', ')} };`;
    return new Function(code)();
}

/* ── Shared assertions ────────────────────────────────────────────────────── */

let prompts = 0, checks = 0;
const fail = (msg) => { throw new Error(msg); };

const SHOW = process.env.SHOW_PROMPTS ? Number(process.env.SHOW_PROMPTS) : 0;
const shown = {};
function wellFormed(p, where) {
    prompts++;
    const suite = where.split(' ')[0];
    if (SHOW && (shown[suite] = (shown[suite] ?? 0) + 1) <= SHOW) {
        console.log(`\n[${suite}] ${p.question}\n  ${p.options.map((o, i) => (i === p.correct ? `(*) ${o}` : `    ${o}`)).join('\n  ')}\n  -> ${p.because}`);
    }
    const strings = [p.question, p.because, ...p.options];
    for (const s of strings) {
        if (typeof s !== 'string' || !s.length) fail(`${where}: empty string in prompt`);
        if (/undefined|NaN|null/.test(s)) fail(`${where}: bad token in "${s}"`);
    }
    if (p.options.length < 2) fail(`${where}: fewer than two options`);
    if (new Set(p.options).size !== p.options.length) fail(`${where}: duplicate option labels — React keys collide`);
    if (!Number.isInteger(p.correct) || p.correct < 0 || p.correct >= p.options.length)
        fail(`${where}: correct index ${p.correct} out of range`);
}
const expect = (p, label, where) => {
    checks++;
    if (p.options[p.correct] !== label) fail(`${where}: correct is "${p.options[p.correct]}", ground truth is "${label}"`);
};

/* ── Deterministic RNG, so a failure is reproducible ──────────────────────── */
let seed = 0x2f6e2b1;
const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return ((seed >>> 0) % 1e6) / 1e6; };
const ri = (n) => Math.floor(rnd() * n);

/* ═════════════════════════ 1. Binary search ══════════════════════════════ */
function testBinarySearch() {
    const src = read('app/searching/binary-search/page.js');
    const predictDecl = arrow(src, 'predictFor');
    // generateSteps lives in the component as a useCallback closing over array/target.
    const m = /const generateSteps = useCallback\(\(\) =>/.exec(src);
    if (!m) fail('binary-search: generateSteps not found');
    const body = sliceBraces(src, m.index + m[0].length);
    const { predictFor, generateSteps } = build(
        [predictDecl, `function generateSteps(array, target) ${body}`],
        ['predictFor', 'generateSteps']);

    let runs = 0;
    for (let t = 0; t < 400; t++) {
        const n = 1 + ri(14);
        const arr = [...new Set(Array.from({ length: n }, () => ri(60)))].sort((a, b) => a - b);
        // Half the runs target a value that is present, half one that may not be.
        const target = rnd() < 0.5 ? arr[ri(arr.length)] : ri(70);
        const steps = generateSteps(arr, target);

        // Ground truth: the decision at each probe, computed from scratch.
        const truth = [];
        let lo = 0, hi = arr.length - 1;
        while (lo <= hi) {
            const mid = Math.floor((lo + hi) / 2);
            if (arr[mid] === target) { truth.push({ mid, label: 'Stop — this is the target' }); break; }
            if (arr[mid] < target) { truth.push({ mid, label: 'Keep the right half' }); lo = mid + 1; }
            else { truth.push({ mid, label: 'Keep the left half' }); hi = mid - 1; }
        }

        let k = 0;
        for (let i = 0; i < steps.length; i++) {
            const p = predictFor(steps[i], steps[i + 1]);
            if (!p) continue;
            if (!steps[i + 1]) fail('binary-search: prompted on the last step');
            const g = truth[k++];
            const where = `binary-search arr=[${arr}] target=${target} probe ${g.mid}`;
            wellFormed(p, where);
            expect(p, g.label, where);
            if (steps[i].mid !== g.mid) fail(`${where}: probe order diverges`);
            // The real next step must agree about whether this was a hit.
            const hit = g.label.startsWith('Stop');
            if (Boolean(steps[i + 1].found) !== hit) fail(`${where}: next step disagrees about the hit`);
        }
        if (k !== truth.length) fail(`binary-search: ${k} prompts for ${truth.length} probes (arr=[${arr}] target=${target})`);
        runs++;
    }
    return runs;
}

/* ═════════════════════════ 2 & 3. BFS / DFS ══════════════════════════════ */
function randomGraph() {
    const n = 3 + ri(10);
    const adj = Object.fromEntries(Array.from({ length: n }, (_, i) => [i, []]));
    const edges = [];
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
        if (rnd() < 0.35) { adj[a].push(b); adj[b].push(a); edges.push([a, b]); }
    }
    // Shuffle each adjacency list so no run depends on ascending neighbour order.
    for (const k of Object.keys(adj)) {
        const l = adj[k];
        for (let i = l.length - 1; i > 0; i--) { const j = ri(i + 1); [l[i], l[j]] = [l[j], l[i]]; }
    }
    return { n, nodes: Array.from({ length: n }, (_, i) => ({ id: i, x: 0, y: 0 })), adj };
}

const DEFAULT_GRAPH = {
    n: 7,
    nodes: Array.from({ length: 7 }, (_, i) => ({ id: i, x: 0, y: 0 })),
    adj: { 0: [1, 2], 1: [0, 3, 4], 2: [0, 4, 5], 3: [1, 6], 4: [1, 2, 6], 5: [2, 6], 6: [3, 4, 5] },
};

function testBFS() {
    const src = read('app/graph-algorithms/breadth-first-search/page.js');
    const { predictFor, generateBFSSteps } = build(
        [arrow(src, 'predictFor'), fn(src, 'generateBFSSteps').decl],
        ['predictFor', 'generateBFSSteps']);

    const cases = [];
    for (let i = 0; i < DEFAULT_GRAPH.n; i++) cases.push([DEFAULT_GRAPH, i]);
    for (let t = 0; t < 300; t++) { const g = randomGraph(); cases.push([g, ri(g.n)]); }

    for (const [g, start] of cases) {
        const steps = generateBFSSteps(start, g.nodes, g.adj);

        // Ground truth: a plain BFS, recording the queue after each node finishes.
        const truth = [];
        const queue = [start], seen = new Set([start]);
        while (queue.length) {
            const cur = queue.shift();
            for (const nb of g.adj[cur] || []) if (!seen.has(nb)) { seen.add(nb); queue.push(nb); }
            if (queue.length >= 2) truth.push(`Node ${queue[0]}`);
        }

        let k = 0;
        for (let i = 0; i < steps.length; i++) {
            const p = predictFor(steps[i], steps[i + 1]);
            if (!p) continue;
            const next = steps[i + 1];
            if (!next) fail('bfs: prompted on the last step');
            const where = `bfs start=${start} adj=${JSON.stringify(g.adj)} prompt ${k}`;
            wellFormed(p, where);
            expect(p, truth[k++], where);
            // The next step must really be the dequeue of the front node.
            const dequeued = next.bfsOrder[next.bfsOrder.length - 1];
            checks++;
            if (p.options[p.correct] !== `Node ${dequeued}`) fail(`${where}: next step dequeued ${dequeued}`);
        }
        if (k !== truth.length) fail(`bfs start=${start}: ${k} prompts for ${truth.length} decision points`);
    }
    return cases.length;
}

function testDFS() {
    const src = read('app/graph-algorithms/depth-first-search/page.js');
    const { predictFor, generateDFSSteps } = build(
        [arrow(src, 'predictFor'), fn(src, 'generateDFSSteps').decl],
        ['predictFor', 'generateDFSSteps']);

    const cases = [];
    for (let i = 0; i < DEFAULT_GRAPH.n; i++) cases.push([DEFAULT_GRAPH, i]);
    for (let t = 0; t < 300; t++) { const g = randomGraph(); cases.push([g, ri(g.n)]); }

    for (const [g, start] of cases) {
        const steps = generateDFSSteps(start, g.nodes, g.adj);

        // Ground truth: a plain recursive DFS, recording the backtrack target.
        const truth = [];
        const seen = new Set(), stack = [];
        const visit = (node) => {
            seen.add(node); stack.push(node);
            for (const nb of g.adj[node] || []) if (!seen.has(nb)) visit(nb);
            stack.pop();
            if (stack.length >= 1 && stack.length + 1 >= 2) {
                // predictFor prompts when the post-pop stack has >= 2 entries
                if (stack.length >= 2) truth.push(`Node ${stack[stack.length - 1]}`);
            }
        };
        visit(start);

        let k = 0;
        for (let i = 0; i < steps.length; i++) {
            const p = predictFor(steps[i], steps[i + 1]);
            if (!p) continue;
            const next = steps[i + 1];
            if (!next) fail('dfs: prompted on the last step');
            const where = `dfs start=${start} adj=${JSON.stringify(g.adj)} prompt ${k}`;
            wellFormed(p, where);
            expect(p, truth[k++], where);
            // The next step must really resume at that node.
            checks++;
            if (p.options[p.correct] !== `Node ${next.currentNode}`) fail(`${where}: next step resumed at ${next.currentNode}`);
        }
        if (k !== truth.length) fail(`dfs start=${start}: ${k} prompts for ${truth.length} decision points`);
    }
    return cases.length;
}

/* ═════════════════════════ 4. Binary search tree ═════════════════════════ */
function testBST() {
    const src = read('app/trees/binary-search-tree/page.js');
    const { predictFor, genSearch, genInsert, buildTree } = build([
        fn(src, 'insertNode').decl,
        fn(src, 'buildTree').decl,
        fn(src, 'genSearch').decl,
        fn(src, 'genInsert').decl,
        arrow(src, 'nodeByVal'),
        arrow(src, 'predictFor'),
    ], ['predictFor', 'genSearch', 'genInsert', 'buildTree']);

    let runs = 0;
    for (let t = 0; t < 400; t++) {
        const vals = [...new Set(Array.from({ length: 1 + ri(14) }, () => 1 + ri(99)))];
        const tree = buildTree(vals);
        const insert = rnd() < 0.5;
        const probe = rnd() < 0.5 ? vals[ri(vals.length)] : 1 + ri(99);
        const steps = insert ? genInsert(tree, probe) : genSearch(tree, probe);

        // Ground truth: walk the tree by hand, recording every comparison that
        // the generator turns into a 'comparing' step.
        const truth = [];
        let node = tree;
        while (node) {
            if (probe === node.val) break;
            const goLeft = probe < node.val;
            const child = goLeft ? node.left : node.right;
            if (insert && !child) break;         // genInsert emits 'inserted', not 'comparing'
            const side = goLeft ? 'left' : 'right';
            const kid = goLeft ? node.left : node.right;
            truth.push({
                node: node.val,
                label: kid ? `Go ${side}, to ${kid.val}` : `Go ${side} — no child there`,
                childVal: kid ? kid.val : null,
            });
            node = child;
        }

        let k = 0;
        for (let i = 0; i < steps.length; i++) {
            const p = predictFor(steps[i], steps[i + 1]);
            if (!p) continue;
            const next = steps[i + 1];
            if (!next) fail('bst: prompted on the last step');
            const g = truth[k++];
            const where = `bst ${insert ? 'insert' : 'search'} vals=[${vals}] probe=${probe} at node ${g?.node}`;
            if (!g) fail(`${where}: more prompts than decision points`);
            wellFormed(p, where);
            expect(p, g.label, where);
            if (steps[i].current !== g.node) fail(`${where}: prompted at node ${steps[i].current}`);
            // The next step must really land on that child (or report a dead end).
            // 'inserted' is the exception: when the chosen child is where the new
            // value goes, the generator jumps straight to the insertion and its
            // `current` is the inserted value, not the child.
            checks++;
            if (g.childVal === null) {
                if (next.phase !== 'not_found') fail(`${where}: expected a dead end, next phase is ${next.phase}`);
            } else if (next.phase !== 'inserted' && next.current !== g.childVal) {
                fail(`${where}: next step landed on ${next.current}, expected ${g.childVal}`);
            }
        }
        if (k !== truth.length) fail(`bst ${insert ? 'insert' : 'search'} vals=[${vals}] probe=${probe}: ${k} prompts for ${truth.length} decision points`);
        runs++;
    }
    return runs;
}

/* ═════════════════════════ 5. Union by rank ══════════════════════════════ */
function testUnionByRank() {
    const src = read('app/union-find/union-by-rank/page.js');
    const { predictFor, generateSteps } = build([
        fn(src, 'makeUF').decl,
        fn(src, 'snapUF').decl,
        fn(src, 'findRoot').decl,
        fn(src, 'generateSteps').decl,
        arrow(src, 'predictFor'),
    ], ['predictFor', 'generateSteps']);

    let runs = 0;
    for (let t = 0; t < 400; t++) {
        const n = 2 + ri(12);
        const ops = Array.from({ length: 1 + ri(14) }, () => [ri(n), ri(n)]).filter(([a, b]) => a !== b);
        if (!ops.length) continue;
        const steps = generateSteps(n, ops);

        // Ground truth: union by rank, from scratch.
        const parent = Array.from({ length: n }, (_, i) => i);
        const rank = Array(n).fill(0);
        const root = (x) => { while (parent[x] !== x) x = parent[x]; return x; };
        const truth = [];
        for (const [a, b] of ops) {
            const ra = root(a), rb = root(b);
            if (ra === rb) continue;
            if (rank[ra] < rank[rb]) { truth.push({ winner: rb, loser: ra }); parent[ra] = rb; }
            else if (rank[ra] > rank[rb]) { truth.push({ winner: ra, loser: rb }); parent[rb] = ra; }
            else { truth.push({ winner: ra, loser: rb }); parent[rb] = ra; rank[ra]++; }
        }

        let k = 0;
        for (let i = 0; i < steps.length; i++) {
            const p = predictFor(steps[i], steps[i + 1]);
            if (!p) continue;
            const next = steps[i + 1];
            if (!next) fail('union-by-rank: prompted on the last step');
            const g = truth[k++];
            const where = `union-by-rank n=${n} ops=${JSON.stringify(ops)} union ${k - 1}`;
            if (!g) fail(`${where}: more prompts than merging unions`);
            wellFormed(p, where);
            expect(p, `Node ${g.winner}`, where);
            // The next step must really re-point the loser at the winner.
            checks++;
            if (next.parent[g.loser] !== g.winner) fail(`${where}: next step set parent[${g.loser}] = ${next.parent[g.loser]}`);
        }
        if (k !== truth.length) fail(`union-by-rank n=${n}: ${k} prompts for ${truth.length} merging unions`);
        runs++;
    }
    return runs;
}

/* ── Run ──────────────────────────────────────────────────────────────────── */
const suites = [
    ['binary-search', testBinarySearch],
    ['breadth-first-search', testBFS],
    ['depth-first-search', testDFS],
    ['binary-search-tree', testBST],
    ['union-by-rank', testUnionByRank],
];

let allRuns = 0;
for (const [name, run] of suites) {
    const before = prompts;
    const n = run();
    console.log(`  ${name.padEnd(22)} ${String(n).padStart(4)} runs  ${String(prompts - before).padStart(6)} prompts`);
    allRuns += n;
}
console.log(`\nOK — ${allRuns} runs, ${prompts} prompts, ${checks} ground-truth assertions, 0 failures.`);
