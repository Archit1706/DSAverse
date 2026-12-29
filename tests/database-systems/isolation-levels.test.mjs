import { loadPage, rng, pick, randInt, makeChecker, scanStrings, checkPrompt } from './load-page.mjs';

const P = loadPage('app/database-systems/transaction-isolation-levels/page.js',
    ['generateSteps', 'predictFor', 'SCENARIOS', 'LEVELS', 'MATRIX', 'interleave', 'serialRun', 'INITIAL_ROWS', 'RICH']);
const c = makeChecker('transaction-isolation-levels');

/* 1. The engine must reproduce the textbook table. */
const ANSI = {
    dirty:         { RU: true, RC: false, RR: false, SER: false },
    nonrepeatable: { RU: true, RC: true,  RR: false, SER: false },
    phantom:       { RU: true, RC: true,  RR: true,  SER: false },
    lost:          { RU: true, RC: true,  RR: false, SER: false },
};
c.eq(P.MATRIX, ANSI, 'isolation matrix');
{
    // The lost-update scenario at RR must end at the serial result, via a deadlock + retry.
    const sc = P.SCENARIOS.find(s => s.id === 'lost');
    const st = P.generateSteps(sc.plan, 'RR', sc);
    const last = st[st.length - 1];
    c.eq(last.rows.find(r => r.id === 'A').committed, 120, 'lost update RR final A');
    c.ok(st.some(s => s.event && s.event.kind === 'deadlock'), 'lost update RR deadlocks');
}

/* 2. Random scripts. */
const LEVEL_IDS = ['RU', 'RC', 'RR', 'SER'];
function randomScript(r, t, canInsert) {
    const ops = [];
    const vars = [];
    const n = randInt(r, 1, 4);
    for (let i = 0; i < n; i++) {
        const k = r();
        if (k < 0.35) { const v = `v${t}${i}`; vars.push(v); ops.push({ t, kind: 'read', key: pick(r, ['A', 'B']), into: v }); }
        else if (k < 0.65) {
            const set = vars.length && r() < 0.6 ? { from: pick(r, vars), add: pick(r, [10, -20, 50]) } : { value: randInt(r, 5, 40) * 10 };
            ops.push({ t, kind: 'write', key: pick(r, ['A', 'B']), set });
        }
        else if (k < 0.85) ops.push({ t, kind: 'count', into: `n${t}${i}` });
        else if (canInsert && !ops.some(o => o.kind === 'insert')) ops.push({ t, kind: 'insert', key: 'C', set: { value: pick(r, [120, 300]) } });
        else { const v = `v${t}${i}`; vars.push(v); ops.push({ t, kind: 'read', key: pick(r, ['A', 'B']), into: v }); }
    }
    ops.push({ t, kind: r() < 0.8 ? 'commit' : 'abort' });
    return ops;
}

const sameState = (a, b) => {
    const ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
    return JSON.stringify(ka) === JSON.stringify(kb) && ka.every(k => a[k] === b[k]);
};

function checkStream(steps, plan, level, where) {
    const last = steps[steps.length - 1];
    c.ok(last.final === true, `${where}: no final step`);
    c.ok(last.txns.every(tx => tx.status === 'committed' || tx.status === 'aborted'), `${where}: unfinished txn ${JSON.stringify(last.txns)}`);
    scanStrings(steps.map(s => s.explanation), (m) => c.ok(false, `${where}: ${m}`));

    // Independent replay of the event stream.
    const committed = Object.fromEntries(P.INITIAL_ROWS.map(r => [r.id, r.balance]));
    let pend = { 1: {}, 2: {} };
    const firstRead = { 1: {}, 2: {} }, firstCount = { 1: null, 2: null }, wrote = { 1: {}, 2: {} }, wroteAfterCount = { 1: false, 2: false };
    const attempt = { 1: 1, 2: 1 };
    const seenA = { dirty: false, nonrepeatable: false, phantom: false };
    for (let i = 1; i < steps.length; i++) {
        const s = steps[i], e = s.event;
        const byRow = {};
        for (const l of s.locks) (byRow[l.id] ??= []).push(l);
        for (const [id, ls] of Object.entries(byRow)) {
            const xs = ls.filter(l => l.mode === 'X');
            c.ok(xs.length <= 1, `${where}: two X locks on ${id}`);
            if (xs.length) c.ok(ls.every(l => l.t === xs[0].t), `${where}: X and S by different txns on ${id}`);
        }
        if (!e) continue;
        const t = e.t, u = 3 - t;
        if (e.attempt !== attempt[t]) { attempt[t] = e.attempt; pend[t] = {}; firstRead[t] = {}; firstCount[t] = null; wrote[t] = {}; wroteAfterCount[t] = false; }
        const value = (id) => (id in pend[t] ? pend[t][id] : level === 'RU' && id in pend[u] ? pend[u][id] : (id in committed ? committed[id] : null));
        if (e.kind === 'read') {
            if (level !== 'RU') c.ok(!(e.key in pend[u]), `${where}: read at ${level} ran while other txn had an uncommitted write`);
            c.eq(e.result, value(e.key), `${where} step ${i}: read result`);
            if (!(e.key in pend[t]) && e.key in pend[u] && level === 'RU') seenA.dirty = true;
            if (firstRead[t][e.key] !== undefined && firstRead[t][e.key] !== e.result && !wrote[t][e.key]) seenA.nonrepeatable = true;
            if ((level === 'RR' || level === 'SER') && firstRead[t][e.key] !== undefined && !wrote[t][e.key])
                c.eq(e.result, firstRead[t][e.key], `${where}: repeatable read broken`);
            if (firstRead[t][e.key] === undefined) firstRead[t][e.key] = e.result;
        } else if (e.kind === 'count') {
            if (level !== 'RU') c.ok(Object.keys(pend[u]).length === 0, `${where}: count at ${level} scanned past uncommitted rows`);
            const ids = new Set([...Object.keys(committed), ...Object.keys(pend[t]), ...(level === 'RU' ? Object.keys(pend[u]) : [])]);
            const n = [...ids].filter(id => { const v = value(id); return v !== null && v > P.RICH; }).length;
            c.eq(e.result, n, `${where} step ${i}: count result`);
            const cleanIds = new Set([...Object.keys(committed), ...Object.keys(pend[t])]);
            const clean = [...cleanIds].filter(id => { const v = id in pend[t] ? pend[t][id] : committed[id]; return v !== null && v !== undefined && v > P.RICH; }).length;
            if (clean !== n) seenA.dirty = true;
            if (firstCount[t] !== null && firstCount[t] !== e.result && !wroteAfterCount[t]) seenA.phantom = true;
            if (level === 'SER' && firstCount[t] !== null && !wroteAfterCount[t]) c.eq(e.result, firstCount[t], `${where}: phantom at SER`);
            if (firstCount[t] === null) firstCount[t] = e.result;
        } else if (e.kind === 'write' || e.kind === 'insert') {
            c.ok(!(e.key in pend[u]), `${where}: dirty write`);
            pend[t][e.key] = e.result; wrote[t][e.key] = true; if (firstCount[t] !== null) wroteAfterCount[t] = true;
        } else if (e.kind === 'commit') {
            Object.assign(committed, pend[t]); pend[t] = {};
        } else if (e.kind === 'abort' || e.kind === 'deadlock') {
            pend[t] = {};
        } else if (e.kind === 'wait') {
            c.ok(e.holders.length > 0, `${where}: wait with no holder`);
        }
        if (e.kind === 'deadlock') {
            const other = steps[i - 1].txns.find(x => x.t === u);
            c.ok(other.status === 'waiting' && other.waitingOn.includes(t), `${where}: deadlock declared without a cycle`);
        }
    }
    for (const k of ['dirty', 'nonrepeatable', 'phantom']) c.eq(last.anomalies[k], seenA[k], `${where}: anomaly flag ${k}`);
    const fin = Object.fromEntries(last.rows.map(r => [r.id, r.committed]));
    c.ok(sameState(fin, committed), `${where}: final state ${JSON.stringify(fin)} vs replay ${JSON.stringify(committed)}`);

    // At RR and SER the outcome must equal some serial order of the committed transactions.
    if (level === 'RR' || level === 'SER') {
        const done = last.txns.filter(x => x.status === 'committed').map(x => x.t);
        const orders = done.length === 2 ? [[1, 2], [2, 1]] : [done];
        c.ok(orders.some(o => sameState(P.serialRun(plan, o), fin)), `${where}: ${level} outcome not serializable ${JSON.stringify(fin)}`);
    }
}

function checkPrompts(steps, level, where) {
    for (let i = 0; i + 1 < steps.length; i++) {
        const s = steps[i], n = steps[i + 1], e = n.event;
        const p = P.predictFor(s, n);
        const kind = e ? (e.kind === 'wait' ? e.opKind : e.kind) : null;
        const isIssue = Boolean(e && (kind === 'read' || kind === 'count') && !e.resumed);
        if (!isIssue) { c.ok(!p, `${where} step ${i}: prompt on a non-read step`); continue; }
        // A prompt is owed whenever the read is contested (another txn holds X on
        // what it reads) or the candidates on screen disagree.
        {
            const t = e.t;
            const me = s.txns.find(x => x.t === t), other = s.txns.find(x => x.t !== t);
            const mine = s.timeline.filter(x => x.t === t && x.attempt === me.attempt);
            const blockedW = other.status === 'waiting' ? s.timeline.filter(x => x.t === other.t && x.kind === 'wait').pop() : null;
            const xOther = (id) => s.locks.some(l => l.id === id && l.mode === 'X' && l.t !== t);
            const cand = new Set();
            let contested;
            if (kind === 'read') {
                const row = s.rows.find(r => r.id === e.key);
                if (row.committed !== null) cand.add(row.committed);
                if (row.pending) cand.add(row.pending.value);
                if (blockedW && blockedW.opKind === 'write' && blockedW.key === e.key) cand.add(blockedW.wouldWrite);
                const prev = mine.filter(x => x.kind === 'read' && x.key === e.key).pop();
                if (prev) cand.add(prev.result);
                contested = xOther(e.key);
            } else {
                const cnt = (vals) => vals.filter(v => v !== null && v > P.RICH).length;
                cand.add(cnt(s.rows.map(r => r.committed)));
                cand.add(cnt(s.rows.map(r => (r.pending ? r.pending.value : r.committed))));
                if (blockedW && (blockedW.opKind === 'write' || blockedW.opKind === 'insert'))
                    cand.add(cnt(s.rows.filter(r => r.id !== blockedW.key).map(r => r.committed).concat([blockedW.wouldWrite])));
                const prev = mine.filter(x => x.kind === 'count').pop();
                if (prev) cand.add(prev.result);
                contested = s.rows.some(r => xOther(r.id));
            }
            const owed = contested || cand.size >= 2;
            c.ok(Boolean(p) === owed, `${where} step ${i}: prompt presence ${Boolean(p)} vs owed ${owed}`);
        }
        if (!p) continue;
        checkPrompt(c, p, `${where} step ${i}`);
        // what the real next step does
        const noun = kind === 'read' ? 'Returns' : 'Counts';
        const actual = e.kind === 'wait' ? 'Waits for a lock' : `${noun} ${e.result}`;
        c.eq(p.options[p.correct], actual, `${where} step ${i}: correct vs next step`);
        // ground truth from the state on screen and the level's read rule
        const t = e.t;
        const otherX = (id) => s.locks.some(l => l.id === id && l.mode === 'X' && l.t !== t);
        const visible = (r) => (r.pending && (r.pending.t === t || level === 'RU') ? r.pending.value : r.committed);
        let expect;
        if (kind === 'read') {
            const row = s.rows.find(r => r.id === e.key);
            expect = level !== 'RU' && otherX(e.key) ? 'Waits for a lock' : `Returns ${visible(row)}`;
        } else {
            expect = level !== 'RU' && s.rows.some(r => otherX(r.id))
                ? 'Waits for a lock'
                : `Counts ${s.rows.filter(r => { const v = visible(r); return v !== null && v > P.RICH; }).length}`;
        }
        c.eq(p.options[p.correct], expect, `${where} step ${i}: ground truth`);
    }
}

const r = rng(20261020);
const correctIdx = {};
const textbook = {};
const tally = (steps) => { for (let i = 0; i + 1 < steps.length; i++) { const p = P.predictFor(steps[i], steps[i + 1]); if (p) correctIdx[p.correct] = (correctIdx[p.correct] ?? 0) + 1; } };
for (const sc of P.SCENARIOS) {
    for (const level of LEVEL_IDS) {
        for (let k = 0; k < 40; k++) {
            const plan = k === 0 ? sc.plan : P.interleave(sc.plan, r);
            if (k === 0) { const st0 = P.generateSteps(plan, level, sc); for (let i = 0; i + 1 < st0.length; i++) { const p = P.predictFor(st0[i], st0[i + 1]); if (p) textbook[p.correct] = (textbook[p.correct] ?? 0) + 1; } }
            const steps = P.generateSteps(plan, level, sc);
            c.runs++;
            checkStream(steps, plan, level, `${sc.id}/${level}#${k}`);
            checkPrompts(steps, level, `${sc.id}/${level}#${k}`);
            tally(steps);
        }
    }
}
for (let k = 0; k < 800; k++) {
    const a = randomScript(r, 1, true), b = randomScript(r, 2, false);
    const plan = P.interleave([...a, ...b], r);
    const level = LEVEL_IDS[k % 4];
    const sc = { id: 'random', target: 'dirty', retry: r() < 0.5, story: 'Random.' };
    const steps = P.generateSteps(plan, level, sc);
    c.runs++;
    checkStream(steps, plan, level, `random#${k}/${level}`);
    checkPrompts(steps, level, `random#${k}/${level}`);
    tally(steps);
}
console.log('correct-option index spread (all):', JSON.stringify(correctIdx), ' textbook interleavings:', JSON.stringify(textbook));
if (process.env.SHOW_PROMPTS) {
    const sc = P.SCENARIOS[0];
    const st = P.generateSteps(sc.plan, 'RC', sc);
    for (let i = 0; i + 1 < st.length; i++) { const p = P.predictFor(st[i], st[i + 1]); if (p) console.log(JSON.stringify(p)); }
}
process.exitCode = c.report() ? 1 : 0;
