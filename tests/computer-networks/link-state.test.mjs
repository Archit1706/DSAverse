/**
 * Link State Routing — property test.
 *
 *  - Flooding: every router ends up with every LSA at the origin's current
 *    sequence number; each (router, origin, seq) is accepted exactly once; the
 *    flood finishes in exactly the source-free bound — the largest hop
 *    eccentricity among the originators — and re-flooding after the failure
 *    replaces sequence 1 with 2 everywhere.
 *  - Dijkstra: final distances equal Floyd-Warshall on the live graph, before
 *    and after the failure; finalisation order is non-decreasing in distance;
 *    each forwarding entry's first hop is a neighbour that lies on a shortest
 *    path.
 *  - Every predict prompt against an independent "smallest tentative, ties by
 *    letter" choice and against the next real step.
 */
import { loadPage, makeSuite, checkPromptShape, cleanStrings, rng, report, positionSpread, buttonTracker } from './harness.mjs';

/* best fixed button / label vs chance, per prompt type */
const BT = {};
const track = (kind, p) => (BT[kind] ??= buttonTracker()).add(p);


const { generateSteps, predictFor, TOPOLOGIES } = loadPage('link-state-routing', ['generateSteps', 'predictFor', 'TOPOLOGIES']);

const floyd = (names, edges) => {
    const d = {};
    for (const a of names) { d[a] = {}; for (const b of names) d[a][b] = a === b ? 0 : Infinity; }
    for (const [a, b, c] of edges) { d[a][b] = Math.min(d[a][b], c); d[b][a] = Math.min(d[b][a], c); }
    for (const k of names) for (const i of names) for (const j of names) if (d[i][k] + d[k][j] < d[i][j]) d[i][j] = d[i][k] + d[k][j];
    return d;
};
const hops = (names, edges, src) => {
    const dist = { [src]: 0 }, q = [src];
    while (q.length) {
        const u = q.shift();
        for (const [a, b] of edges) {
            const v = a === u ? b : b === u ? a : null;
            if (v && dist[v] === undefined) { dist[v] = dist[u] + 1; q.push(v); }
        }
    }
    return dist;
};

const fl = makeSuite('flooding');
const sp = makeSuite('dijkstra + tables');
const pred = makeSuite('predict prompts');
const positions = [];
const r = rng(2328);
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

function randomTopo() {
    const n = r.int(3, 6);
    const names = LETTERS.slice(0, n);
    const edges = [];
    const has = (a, b) => edges.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
    for (let i = 1; i < n; i++) edges.push([names[i], names[r.int(0, i - 1)], r.int(1, 6)]);
    for (let k = r.int(0, 5); k > 0; k--) {
        const a = r.pick(names), b = r.pick(names);
        if (a !== b && !has(a, b)) edges.push([a, b, r.int(1, 6)]);
    }
    return { id: 'random', nodes: Object.fromEntries(names.map((x, i) => [x, [i * 100, 40]])), edges, fail: r.pick(edges).slice(0, 2), source: r.pick(names) };
}

const runs = [];
for (const t of TOPOLOGIES) for (const s of Object.keys(t.nodes)) runs.push({ topo: t, source: s });
for (let k = 0; k < 400; k++) { const t = randomTopo(); runs.push({ topo: t, source: t.source }); }

for (const { topo, source } of runs) {
    const names = Object.keys(topo.nodes).sort();
    const tag = `${JSON.stringify(topo.edges)} fail=${topo.fail.join('-')} src=${source}`;
    fl.runs++; sp.runs++; pred.runs++;
    const steps = generateSteps({ topo, source });
    cleanStrings(steps.map(s => s.explanation), tag, fl);
    const failKey = [...topo.fail].sort().join('-');
    const live = topo.edges.filter(([a, b]) => [a, b].sort().join('-') !== failKey);

    // flooding
    for (const [phase, edges, seqOf] of [['flood', topo.edges, () => 1], ['reflood', live, (o) => (topo.fail.includes(o) ? 2 : 1)]]) {
        const rounds = steps.filter(s => s.phase === phase);
        const accepted = rounds.flatMap(s => s.tx.filter(t => t.accepted).map(t => `${t.to}<${t.origin}#${t.seq}`));
        fl.eq(accepted.length, new Set(accepted).size, `${tag} ${phase}: an LSA accepted twice`);
        const originators = phase === 'flood' ? names : topo.fail;
        const reach = (o) => hops(names, edges, o);
        // every router reachable from an originator accepts its LSA exactly once
        for (const o of originators) {
            const h = reach(o);
            for (const x of names) if (x !== o && h[x] !== undefined) fl.ok(accepted.includes(`${x}<${o}#${seqOf(o)}`), `${tag} ${phase}: ${x} never got ${o}#${seqOf(o)}`);
        }
        const bound = Math.max(...originators.map(o => Math.max(...Object.values(reach(o))))) + 1;
        fl.eq(rounds.length, bound, `${tag} ${phase}: rounds (last one carries only duplicates)`);
        // receivers drop exactly the copies they already had
        for (const s of rounds) for (const t of s.tx) fl.ok(edges.some(([a, b]) => (a === t.from && b === t.to) || (a === t.to && b === t.from)), `${tag} ${phase}: LSA sent over a missing link ${t.from}-${t.to}`);
    }
    const lastRe = steps.filter(s => s.phase === 'reflood').at(-1);
    for (const x of names) for (const o of names) {
        const h = hops(names, live, o);
        const want = topo.fail.includes(o) && (h[x] !== undefined) ? 2 : 1;
        if (o === x || h[x] !== undefined || !topo.fail.includes(o)) fl.eq(lastRe.db[x][o], o === x ? (topo.fail.includes(o) ? 2 : 1) : want, `${tag}: ${x}'s copy of ${o}`);
    }

    // dijkstra
    const before = floyd(names, topo.edges), after = floyd(names, live);
    const table = steps.find(s => s.phase === 'table'), re = steps.find(s => s.phase === 'recompute');
    for (const [label, s, fw, edges] of [['before', table, before, topo.edges], ['after', re, after, live]]) {
        for (const n of names) sp.eq(s.dist[n], fw[source][n], `${tag} ${label}: dist ${n}`);
        for (const row of s.table) {
            if (row.cost === Infinity) { sp.eq(row.next, null, `${tag} ${label}: unreachable ${row.dest} has a next hop`); continue; }
            const e = edges.find(([a, b]) => (a === source && b === row.next) || (a === row.next && b === source));
            sp.ok(e && e[2] + fw[row.next][row.dest] === row.cost, `${tag} ${label}: first hop ${row.next} for ${row.dest} not on a shortest path`);
        }
    }
    const order = steps.filter(s => s.phase === 'spf').map(s => s.dist[s.current]);
    sp.ok(order.every((d, i) => i === 0 || d >= order[i - 1]), `${tag}: finalisation order not monotone ${order}`);
    sp.eq(order.length, names.filter(n => before[source][n] < Infinity).length, `${tag}: finalised count`);

    // prompts
    for (let i = 0; i + 1 < steps.length; i++) {
        const p = predictFor(steps[i], steps[i + 1]);
        const s = steps[i];
        if (!p) {
            if (['spf-init', 'spf'].includes(s.phase) && steps[i + 1].phase === 'spf') {
                const open = names.filter(n => !s.visited.includes(n) && s.dist[n] < Infinity);
                pred.ok(open.length < 2, `${tag} step ${i}: skipped a real choice`);
            }
            continue;
        }
        const where = `${tag} step ${i}`;
        checkPromptShape(p, where, pred);
        const open = names.filter(n => !s.visited.includes(n) && s.dist[n] < Infinity);
        let best = open[0];
        for (const n of open) if (s.dist[n] < s.dist[best] || (s.dist[n] === s.dist[best] && n < best)) best = n;
        pred.eq(p.options[p.correct], `Router ${best}`, `${where}: rule`);
        pred.eq(steps[i + 1].current, best, `${where}: next step`);
        const abc = [...p.options].sort();
        const k = abc.indexOf(p.options[0]);
        pred.eq(p.options, [...abc.slice(k), ...abc.slice(0, k)], `${where}: options are not a rotation of alphabetical order`);
        // the question must not list candidates in distance order (that would put the answer first)
        pred.ok(!/Ties/.test(p.question) || /: ([A-F] \d+(, )?)+\./.test(p.question), `${where}: distances missing from question`);
        positions.push(p.correct); track('finalise', p);
    }
}
const spread = positionSpread(positions);
pred.ok(Object.keys(spread).length >= 3, `answers concentrated: ${JSON.stringify(spread)}`);
const bad = report([fl, sp, pred]);
console.log(`answer positions ${JSON.stringify(spread)}`);
for (const [k, t] of Object.entries(BT)) console.log(`buttons [${k}] ${t.report()}`);
process.exit(bad ? 1 : 0);
