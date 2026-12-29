import { loadPage, rng, randInt, pick, makeChecker, scanStrings, checkPrompt } from './load-page.mjs';

const P = loadPage('app/database-systems/two-phase-locking/page.js', ['generateSteps', 'predictFor', 'PRESETS', 'interleave']);
const c = makeChecker('two-phase-locking');

/* A random transaction already in two-phase form: lock everything it needs
   (growing), use it, then unlock (shrinking), then commit or abort. */
function randomTxn(r, t) {
    const items = ['A', 'B', 'C'].filter(() => r() < 0.6);
    if (!items.length) items.push(pick(r, ['A', 'B', 'C']));
    const ops = [];
    const uses = items.map(item => ({ item, write: r() < 0.5 }));
    for (const u of uses) {
        ops.push({ t, kind: 'lock', item: u.item, mode: u.write ? 'X' : 'S' });
        ops.push({ t, kind: u.write ? 'write' : 'read', item: u.item, mode: null });
    }
    // shuffle the unlocks a little but keep them after every lock
    const unlocks = uses.map(u => ({ t, kind: 'unlock', item: u.item, mode: null })).sort(() => r() - 0.5);
    if (r() < 0.7) ops.push(...unlocks);
    ops.push({ t, kind: r() < 0.85 ? 'commit' : 'abort', item: null, mode: null });
    return ops;
}

function hasCycle(nodes, edges) {
    const state = {};
    const dfs = (u) => {
        state[u] = 1;
        for (const e of edges.filter(x => x.from === u)) {
            if (state[e.to] === 1) return true;
            if (!state[e.to] && dfs(e.to)) return true;
        }
        state[u] = 2;
        return false;
    };
    return nodes.some(n => !state[n] && dfs(n));
}

const spread = {};
function check(plan, mode, where) {
    const steps = P.generateSteps(plan, mode, 'Test.');
    c.runs++;
    scanStrings(steps.map(s => s.explanation), (m) => c.ok(false, `${where}: ${m}`));
    const last = steps[steps.length - 1];
    c.ok(last.final, `${where}: no final step`);
    c.ok(last.txns.every(x => x.status === 'committed' || x.status === 'aborted'), `${where}: txn left unfinished`);

    const released = {};       // t -> has actually released a lock
    for (let i = 1; i < steps.length; i++) {
        const s = steps[i], prev = steps[i - 1];
        // 1. granted locks are compatible
        for (const it of s.items) {
            const xs = it.granted.filter(g => g.mode === 'X');
            c.ok(xs.length === 0 || it.granted.length === 1, `${where} step ${i}: incompatible locks on ${it.name}`);
        }
        // 6. a cycle in the waits-for graph exists only on the step that declares the deadlock
        const cyclic = hasCycle(s.ids, s.waits);
        const declares = s.event && s.event.kind === 'wait' && s.event.deadlock && s.timeline.length === prev.timeline.length + 1;
        c.ok(cyclic === Boolean(declares), `${where} step ${i}: waits-for cycle ${cyclic} vs declared ${Boolean(declares)}`);
        if (s.timeline.length !== prev.timeline.length + 1) continue;
        const e = s.event, t = e.t;
        const before = prev.txns.find(x => x.t === t);
        if (e.kind === 'lock') c.ok(!released[t], `${where} step ${i}: T${t} locked after releasing (not 2PL)`);
        if (e.kind === 'unlock' || e.kind === 'commit') released[t] = true;
        // 3. strict 2PL never releases an exclusive lock before the end
        if (mode === 'strict' && e.kind === 'unlock') c.eq(before.held[e.item], 'S', `${where} step ${i}: strict released an X lock early`);
        // 4. strict never reads dirty and never cascades
        if (mode === 'strict') c.ok(!e.dirty && e.kind !== 'cascade' && e.kind !== 'unrecoverable', `${where} step ${i}: strict allowed ${e.kind}${e.dirty ? ' dirty read' : ''}`);
        // 8. accesses happen under the right lock
        if (e.kind === 'read') c.ok(Boolean(before.held[e.item]), `${where} step ${i}: read without a lock`);
        if (e.kind === 'write') c.eq(before.held[e.item], 'X', `${where} step ${i}: write without X`);
    }

    // 5. the committed transactions' accesses form a conflict-serializable schedule
    const committed = new Set(last.txns.filter(x => x.status === 'committed').map(x => x.t));
    const acc = last.timeline.filter(e => (e.kind === 'read' || e.kind === 'write') && committed.has(e.t));
    const edges = [];
    for (let i = 0; i < acc.length; i++) for (let j = i + 1; j < acc.length; j++) {
        const a = acc[i], b = acc[j];
        if (a.t !== b.t && a.item === b.item && (a.kind === 'write' || b.kind === 'write')) edges.push({ from: a.t, to: b.t });
    }
    c.ok(!hasCycle([...committed], edges), `${where}: committed schedule not conflict-serializable`);

    // 9. predictions
    for (let i = 0; i + 1 < steps.length; i++) {
        const s = steps[i], n = steps[i + 1];
        const p = P.predictFor(s, n);
        const fresh = n.timeline.length === s.timeline.length + 1;
        const e = n.event;
        const row0 = e && e.item ? s.items.find(it => it.name === e.item) : null;
        const isRequest = fresh && e && (e.kind === 'lock' || (e.kind === 'wait' && e.opKind === 'lock')) && !e.resumed
            && !s.txns.find(x => x.t === e.t).held[e.item]
            && (row0.granted.some(g => g.t !== e.t) || row0.queue.length > 0);
        const isUnlock = fresh && e && mode === 'strict' && (e.kind === 'unlock' || e.kind === 'deferred');
        c.ok(Boolean(p) === Boolean(isRequest || isUnlock), `${where} step ${i}: prompt presence`);
        if (!p) continue;
        checkPrompt(c, p, `${where} step ${i}`);
        spread[p.correct] = (spread[p.correct] ?? 0) + 1;
        if (isRequest) {
            const actual = e.kind === 'lock' ? 0 : e.deadlock ? 2 : 1;
            c.eq(p.correct, actual, `${where} step ${i}: request vs next step`);
            // ground truth from the lock table on screen
            const row = s.items.find(it => it.name === e.item);
            const others = row.granted.filter(g => g.t !== e.t);
            const compatible = e.mode === 'S' ? others.every(g => g.mode === 'S') : others.length === 0;
            let truth;
            if (compatible && row.queue.length === 0) truth = 0;
            else {
                const blockers = [...new Set([...others.filter(g => e.mode === 'X' || g.mode === 'X').map(g => g.t), ...row.queue.map(w => w.t)])];
                const edges2 = [...s.waits, ...blockers.map(b => ({ from: e.t, to: b }))];
                truth = hasCycle(s.ids, edges2) ? 2 : 1;
            }
            c.eq(p.correct, truth, `${where} step ${i}: request ground truth`);
        } else {
            const held = s.txns.find(x => x.t === e.t).held[e.item];
            c.eq(p.correct, held === 'S' ? 0 : 1, `${where} step ${i}: unlock ground truth`);
            c.eq(p.correct, e.kind === 'unlock' ? 0 : 1, `${where} step ${i}: unlock vs next step`);
        }
    }
    return steps;
}

const r = rng(42);
for (const pre of P.PRESETS) {
    for (const mode of ['basic', 'strict']) {
        const steps = check(pre.plan, mode, `${pre.id}/${mode}`);
        for (let k = 0; k < 60; k++) check(P.interleave(pre.plan, r), mode, `${pre.id}/${mode}#${k}`);
        if (pre.id === 'cascade') {
            const kinds = steps.map(s => s.event && s.event.kind);
            c.ok(mode === 'basic' ? kinds.includes('cascade') : !kinds.includes('cascade'), `cascade preset in ${mode}`);
        }
        if (pre.id === 'deadlock') c.ok(steps.some(s => s.event && s.event.deadlock), `deadlock preset deadlocks in ${mode}`);
    }
}
for (let k = 0; k < 700; k++) {
    const nT = randInt(r, 2, 3);
    const plan = P.interleave(Array.from({ length: nT }, (_, i) => randomTxn(r, i + 1)).flat(), r);
    check(plan, k % 2 ? 'strict' : 'basic', `random#${k}`);
}
console.log('correct-option index spread:', JSON.stringify(spread));
process.exitCode = c.report() ? 1 : 0;
