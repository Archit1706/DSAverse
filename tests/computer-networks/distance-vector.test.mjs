/**
 * Distance Vector Routing — property test.
 *
 *  - Converged tables, before and after the failure, are compared with
 *    Floyd-Warshall shortest paths on the graph (capped at RIP's 16), for random
 *    connected graphs of 3–6 routers, every destination, with and without
 *    poison reverse.
 *  - Converged next hops are consistent: d(x,y) = c(x,nh) + d(nh,y).
 *  - A separately written synchronous Bellman-Ford replays every round and
 *    must match the page's distances round by round.
 *  - The presets show the advertised behaviour: count-to-infinity on the chain
 *    without the fix, a fast recovery with it, and still a slow one on the
 *    triangle.
 *  - Every predict prompt against the on-screen advertisements and the next step.
 */
import { loadPage, makeSuite, checkPromptShape, cleanStrings, rng, report, positionSpread, buttonTracker } from './harness.mjs';

/* best fixed button / label vs chance, per prompt type */
const BT = {};
const track = (kind, p) => (BT[kind] ??= buttonTracker()).add(p);


const { generateSteps, predictFor, TOPOLOGIES, INF } = loadPage('distance-vector-routing', ['generateSteps', 'predictFor', 'TOPOLOGIES', 'INF']);

function floyd(names, edges) {
    const d = {};
    for (const a of names) { d[a] = {}; for (const b of names) d[a][b] = a === b ? 0 : Infinity; }
    for (const [a, b, c] of edges) { d[a][b] = Math.min(d[a][b], c); d[b][a] = Math.min(d[b][a], c); }
    for (const k of names) for (const i of names) for (const j of names) if (d[i][k] + d[k][j] < d[i][j]) d[i][j] = d[i][k] + d[k][j];
    for (const a of names) for (const b of names) d[a][b] = Math.min(INF, d[a][b]);
    return d;
}

/* Reference rounds: the same protocol, written out again. Tie rule: keep the
   current next hop if it still achieves the minimum, else the first neighbour
   by name achieving it. */
function referenceRounds(names, edges, poison, fail) {
    let live = edges.slice();
    const c = (x, v) => live.find(([a, b]) => (a === x && b === v) || (a === v && b === x))?.[2];
    const nb = (x) => live.flatMap(([a, b]) => (a === x ? [b] : b === x ? [a] : [])).sort();
    let D = {}, N = {};
    for (const x of names) {
        D[x] = {}; N[x] = {};
        for (const y of names) { D[x][y] = x === y ? 0 : INF; N[x][y] = null; }
        for (const v of nb(x)) { D[x][v] = Math.min(INF, c(x, v)); N[x][v] = v; }
    }
    let heard = Object.fromEntries(names.map(x => [x, {}]));
    const recompute = (x) => {
        const d = {}, n = {};
        for (const y of names) {
            if (y === x) { d[y] = 0; n[y] = null; continue; }
            const offers = nb(x).filter(v => heard[x][v]).map(v => [v, Math.min(INF, c(x, v) + heard[x][v][y])]);
            const best = Math.min(INF, ...offers.map(o => o[1]));
            let hop = null;
            if (best < INF) {
                const keep = offers.find(([v, val]) => v === N[x][y] && val === best);
                hop = keep ? keep[0] : offers.find(o => o[1] === best)[0];
            }
            d[y] = best; n[y] = hop;
        }
        return [d, n];
    };
    const trace = [];
    const round = () => {
        const adv = {};
        for (const x of names) for (const v of nb(x)) {
            adv[`${x}>${v}`] = Object.fromEntries(names.map(y => [y, poison && N[x][y] === v ? INF : D[x][y]]));
        }
        heard = Object.fromEntries(names.map(x => [x, Object.fromEntries(nb(x).map(v => [v, adv[`${v}>${x}`]]))]));
        const nd = {}, nn = {};
        for (const x of names) [nd[x], nn[x]] = recompute(x);
        const changed = names.some(x => names.some(y => nd[x][y] !== D[x][y] || nn[x][y] !== N[x][y]));
        D = nd; N = nn;
        trace.push(JSON.parse(JSON.stringify(D)));
        return changed;
    };
    for (let i = 0; i < 12 && round(); i++);
    const before = trace.length;
    const key = [...fail].sort().join('-');
    live = live.filter(([a, b]) => [a, b].sort().join('-') !== key);
    delete heard[fail[0]][fail[1]]; delete heard[fail[1]][fail[0]];
    for (const x of fail) [D[x], N[x]] = recompute(x);
    trace.push(JSON.parse(JSON.stringify(D)));
    for (let i = 0; i < 40 && round(); i++);
    return { trace, before };
}

const conv = makeSuite('converged vs Floyd-Warshall');
const ref = makeSuite('rounds vs reference');
const beh = makeSuite('preset behaviour');
const pred = makeSuite('predict prompts');
const positions = [];
const r = rng(1058);
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

function randomTopo() {
    const n = r.int(3, 6);
    const names = LETTERS.slice(0, n);
    const edges = [];
    const has = (a, b) => edges.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
    for (let i = 1; i < n; i++) edges.push([names[i], names[r.int(0, i - 1)], r.int(1, 5)]);
    for (let k = r.int(0, 4); k > 0; k--) {
        const a = r.pick(names), b = r.pick(names);
        if (a !== b && !has(a, b)) edges.push([a, b, r.int(1, 5)]);
    }
    const fail = r.pick(edges).slice(0, 2);
    return { id: 'random', nodes: Object.fromEntries(names.map((x, i) => [x, [i * 100, 50]])), edges, fail, dest: fail[0] };
}

const runs = [];
for (const t of TOPOLOGIES) for (const poison of [false, true]) runs.push({ topo: t, poison, dest: t.dest });
for (let k = 0; k < 300; k++) {
    const topo = randomTopo();
    const names = Object.keys(topo.nodes);
    runs.push({ topo, poison: k % 2 === 1, dest: r.pick(names) });
}

for (const { topo, poison, dest } of runs) {
    const names = Object.keys(topo.nodes).sort();
    const tag = `${topo.id} ${JSON.stringify(topo.edges)} fail=${topo.fail.join('-')} dest=${dest} poison=${poison}`;
    conv.runs++; ref.runs++; pred.runs++;
    const steps = generateSteps({ topo, poison, dest });
    cleanStrings(steps.map(s => s.explanation), tag, conv);

    const failIdx = steps.findIndex(s => s.phase === 'fail');
    const convergedBefore = steps[failIdx - 1];
    const last = steps[steps.length - 1];
    conv.ok(convergedBefore.converged === true, `${tag}: no convergence before the failure`);
    conv.ok(steps[steps.length - 2].converged === true, `${tag}: no convergence after the failure`);
    const fwBefore = floyd(names, topo.edges);
    const after = topo.edges.filter(([a, b]) => [a, b].sort().join('-') !== [...topo.fail].sort().join('-'));
    const fwAfter = floyd(names, after);
    for (const [label, tables, fw, edges] of [['before', convergedBefore.tables, fwBefore, topo.edges], ['after', last.tables, fwAfter, after]]) {
        for (const x of names) for (const y of names) {
            conv.eq(tables[x][y].d, fw[x][y], `${tag} ${label}: d(${x},${y})`);
            const nh = tables[x][y].nh;
            if (x !== y && tables[x][y].d < INF) {
                const e = edges.find(([a, b]) => (a === x && b === nh) || (a === nh && b === x));
                conv.ok(e && e[2] + tables[nh][y].d === tables[x][y].d, `${tag} ${label}: next hop ${x}->${nh} for ${y} inconsistent`);
            } else if (x !== y) conv.eq(nh, null, `${tag} ${label}: unreachable ${x}->${y} keeps a next hop`);
        }
    }

    // round-by-round against the reference
    const { trace } = referenceRounds(names, topo.edges, poison, topo.fail);
    const pageTrace = steps.filter(s => s.phase === 'update' || s.phase === 'fail').map(s => Object.fromEntries(names.map(x => [x, Object.fromEntries(names.map(y => [y, s.tables[x][y].d]))])));
    ref.eq(pageTrace.length, trace.length, `${tag}: number of rounds`);
    for (let i = 0; i < Math.min(trace.length, pageTrace.length); i++) ref.eq(pageTrace[i], trace[i], `${tag}: round ${i + 1}`);

    // prompts
    const lastIn = {};
    for (let i = 0; i + 1 < steps.length; i++) {
        const p = predictFor(steps[i], steps[i + 1]);
        if (steps[i].phase !== 'send') pred.ok(!p, `${tag} step ${i}: prompt outside a send step`);
        /* In doubt (worked out here from consecutive send steps, not read from
           the page): the current next hop's advertisement changed or the next
           hop is gone, or a neighbour whose advertisement changed now offers no
           more than the current distance. Anyone else must keep its distance —
           checked against the next step, which is the claim that makes this a
           fair filter rather than a way of hiding answers. */
        let cands = [];
        if (steps[i].phase === 'send') {
            const s = steps[i];
            for (const x of s.names) {
                const cur = Object.fromEntries(Object.keys(s.adv[x] ?? {}).map(v => [v, s.adv[v][x][dest]]));
                const prev = lastIn[x];
                lastIn[x] = cur;
                if (x === dest || !Object.keys(cur).length) continue;
                const { d, nh } = s.tables[x][dest];
                let doubt = !prev || Boolean(nh && !(nh in cur));
                for (const v of Object.keys(cur)) {
                    if (prev && prev[v] === cur[v]) continue;
                    if (!prev || v === nh || Math.min(INF, s.costs[[x, v].sort().join('-')] + cur[v]) <= d) doubt = true;
                }
                if (doubt) cands.push(x);
                else pred.eq(steps[i + 1].tables[x][dest].d, d, `${tag} step ${i}: ${x} not in doubt but changed`);
            }
        }
        if (!p) {
            // a send step may skip only when nobody is in doubt, or every candidate value coincides
            if (steps[i].phase === 'send') {
                const s = steps[i];
                if (cands.length) {
                    const x = cands[s.round % cands.length];
                    const now = s.tables[x][dest].d;
                    const offers = Object.keys(s.adv[x]).map(v => Math.min(INF, s.costs[[x, v].sort().join('-')] + s.adv[v][x][dest]));
                    pred.ok(new Set([now, Math.min(INF, now + 1), ...offers, steps[i + 1].tables[x][dest].d]).size === 1, `${tag} step ${i}: skipped a real decision`);
                }
            }
            continue;
        }
        const where = `${tag} step ${i}`;
        checkPromptShape(p, where, pred);
        const s = steps[i];
        const x = /After (\w) reads/.exec(p.question)[1];
        pred.eq(x, cands[s.round % cands.length], `${where}: router asked about`);
        // independent: min over x's live neighbours of cost + what that neighbour's label says
        const offers = Object.keys(s.adv[x]).map(v => Math.min(INF, s.costs[[x, v].sort().join('-')] + s.adv[v][x][dest]));
        const truth = Math.min(INF, ...offers);
        const label = p.options[p.correct];
        pred.ok(truth >= INF ? label.startsWith('∞') : label.split(' ')[0] === String(truth), `${where}: answer ${label} vs ${truth}`);
        pred.eq(steps[i + 1].tables[x][dest].d, truth, `${where}: next step`);
        // labels on screen are exactly what the recompute used
        for (const v of Object.keys(s.adv[x])) {
            const shown = s.adv[v][x][dest];
            const raw = s.tables[v][dest];
            pred.eq(shown, poison && raw.nh === x ? INF : raw.d, `${where}: label ${v}->${x}`);
        }
        positions.push(p.correct); track('distance', p);
    }
}

// what each preset is there to show
const rounds = (id, poison) => {
    const t = TOPOLOGIES.find(x => x.id === id);
    const st = generateSteps({ topo: t, poison, dest: t.dest });
    return st[st.length - 1].roundsAfter;
};
beh.runs = 6;
beh.ok(rounds('chain', false) >= 10, `chain without fix should count to infinity (got ${rounds('chain', false)} rounds)`);
beh.ok(rounds('chain', true) <= 4, `chain with poison reverse should recover fast (got ${rounds('chain', true)})`);
beh.ok(rounds('triangle', true) >= 8, `triangle should still count with poison reverse (got ${rounds('triangle', true)})`);
beh.ok(rounds('backup', false) > rounds('backup', true), `backup path: poison should help (${rounds('backup', false)} vs ${rounds('backup', true)})`);
const chainLoop = generateSteps({ topo: TOPOLOGIES[0], poison: false, dest: 'D' }).some(s => s.loop && s.loop.length === 2);
beh.ok(chainLoop, 'chain without fix should show a two-router loop');
console.log(`recovery rounds — chain ${rounds('chain', false)}/${rounds('chain', true)}, triangle ${rounds('triangle', false)}/${rounds('triangle', true)}, backup ${rounds('backup', false)}/${rounds('backup', true)} (no fix / poison)`);

const spread = positionSpread(positions);
pred.ok(Object.keys(spread).length >= 3, `answers concentrated: ${JSON.stringify(spread)}`);
// the bar: never-think strategies score within 10 points of chance
for (const [k, t] of Object.entries(BT)) pred.ok(t.within(10), `${k}: ${t.report()}`);
const bad = report([conv, ref, beh, pred]);
console.log(`answer positions ${JSON.stringify(spread)}`);
for (const [k, t] of Object.entries(BT)) console.log(`buttons [${k}] ${t.report()}`);
process.exit(bad ? 1 : 0);
