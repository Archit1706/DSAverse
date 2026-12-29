import { loadPage, rng, randInt, pick, makeChecker, scanStrings, checkPrompt } from './load-page.mjs';

const P = loadPage('app/database-systems/serializability/page.js', ['generateSteps', 'predictFor', 'PRESETS', 'randomSchedule']);
const c = makeChecker('serializability');

const permutations = (xs) => xs.length <= 1 ? [xs] : xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map(p => [x, ...p]));

/* Independent: every conflicting pair (by brute force over all index pairs). */
function conflictPairs(s) {
    const out = [];
    for (let i = 0; i < s.length; i++) for (let j = i + 1; j < s.length; j++) {
        const a = s[i], b = s[j];
        if (a.t !== b.t && a.item === b.item && (a.op === 'W' || b.op === 'W')) out.push([i, j]);
    }
    return out;
}
/* Independent: the serial orders that respect every conflict. */
function validSerialOrders(s) {
    const txns = [...new Set(s.map(o => o.t))].sort((a, b) => a - b);
    const pairs = conflictPairs(s);
    return permutations(txns).filter(order => pairs.every(([i, j]) => order.indexOf(s[i].t) < order.indexOf(s[j].t)));
}

function randomSched(r) {
    const nT = randInt(r, 2, 4);
    const items = ['X', 'Y', 'Z'].slice(0, randInt(r, 1, 3));
    const scripts = Array.from({ length: nT }, (_, k) => Array.from({ length: randInt(r, 1, 3) }, () => ({ t: k + 1, op: r() < 0.5 ? 'R' : 'W', item: pick(r, items) })));
    const idx = scripts.map(() => 0);
    const out = [];
    const total = scripts.reduce((n, x) => n + x.length, 0);
    while (out.length < total) {
        const live = scripts.map((_, k) => k).filter(k => idx[k] < scripts[k].length);
        const k = pick(r, live);
        out.push(scripts[k][idx[k]++]);
    }
    return out;
}

const r = rng(77);
const spread = {};
const schedules = [...P.PRESETS.map(p => p.schedule)];
for (let k = 0; k < 300; k++) schedules.push(P.randomSchedule(r));
for (let k = 0; k < 500; k++) schedules.push(randomSched(r));

for (const [n, s] of schedules.entries()) {
    const where = `schedule#${n} ${s.map(o => `${o.op}${o.t}(${o.item})`).join(' ')}`;
    const steps = P.generateSteps(s);
    c.runs++;
    scanStrings(steps.map(x => x.explanation), (m) => c.ok(false, `${where}: ${m}`));
    const last = steps[steps.length - 1];
    const valid = validSerialOrders(s);

    // the pairs found are exactly the conflicting pairs
    c.eq([...last.found].sort((a, b) => a[0] - b[0] || a[1] - b[1]), conflictPairs(s), `${where}: conflict pairs`);
    // edges are exactly the txn pairs those conflicts imply
    const wantEdges = [...new Set(conflictPairs(s).map(([i, j]) => `${s[i].t}>${s[j].t}`))].sort();
    c.eq(last.edges.map(e => `${e.from}>${e.to}`).sort(), wantEdges, `${where}: edges`);
    // verdict against brute force
    const serializable = valid.length > 0;
    c.eq(last.phase === 'serial', serializable, `${where}: verdict`);
    if (serializable) {
        c.ok(valid.some(o => JSON.stringify(o) === JSON.stringify(last.order)), `${where}: order ${last.order} not a valid serial order`);
        // the serial positions put every conflict left-to-right
        for (const [i, j] of conflictPairs(s)) c.ok(last.positions[i] < last.positions[j], `${where}: serial schedule breaks conflict ${i},${j}`);
        c.eq(Object.values(last.positions).sort((a, b) => a - b), s.map((_, i) => i), `${where}: positions are a permutation`);
    } else {
        // the reported cycle is a real cycle in the edge set
        const cyc = last.cycle;
        c.ok(cyc && cyc.length >= 2, `${where}: no cycle reported`);
        if (cyc) for (let k = 0; k < cyc.length; k++) c.ok(last.edges.some(e => e.from === cyc[k] && e.to === cyc[(k + 1) % cyc.length]), `${where}: cycle edge missing`);
    }
    // closesCycle: exactly the first edge after which a cycle exists
    const firstClose = steps.findIndex(x => x.phase === 'edge' && x.cycle);
    if (!serializable) c.ok(firstClose !== -1, `${where}: closing edge never flagged`);
    else c.ok(firstClose === -1, `${where}: cycle flagged on a serializable schedule`);

    // predict prompts
    for (let i = 0; i + 1 < steps.length; i++) {
        const st = steps[i], nx = steps[i + 1];
        const p = P.predictFor(st, nx);
        if (st.phase === 'pair') c.ok(Boolean(p), `${where}: pair step without prompt`);
        if (!p) continue;
        checkPrompt(c, p, `${where} step ${i}`);
        spread[p.correct] = (spread[p.correct] ?? 0) + 1;
        if (st.phase === 'pair') {
            const [a, b] = st.pair;
            // ground truth: earlier op's txn -> later op's txn
            c.eq(p.options[p.correct], `T${s[a].t} → T${s[b].t}`, `${where}: pair edge truth`);
            // what the next step actually adds (or already had)
            c.ok(nx.edges.some(e => `T${e.from} → T${e.to}` === p.options[p.correct]), `${where}: next step lacks the edge`);
        } else if (st.phase === 'check') {
            c.eq(p.correct === 0, serializable, `${where}: check truth`);
            c.eq(p.correct === 0, nx.phase !== 'cycle', `${where}: check vs next`);
        } else if (st.phase === 'topo') {
            c.eq(p.options[p.correct], `T${nx.pick}`, `${where}: topo vs next`);
            // ground truth: the unique remaining txn with no incoming edge from the remaining set
            const remaining = st.txns.filter(t => !st.order.includes(t));
            const free = remaining.filter(t => !last.edges.some(e => e.to === t && remaining.includes(e.from)));
            c.eq(free.length, 1, `${where}: topo prompt with ambiguous choice`);
            c.eq(p.options[p.correct], `T${free[0]}`, `${where}: topo truth`);
        } else c.ok(false, `${where}: prompt on unexpected phase ${st.phase}`);
    }
}
console.log('correct-option index spread:', JSON.stringify(spread));
process.exitCode = c.report() ? 1 : 0;
