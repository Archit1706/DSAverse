import { loadPage, rng, randInt, pick, makeChecker, scanStrings, checkPrompt } from './load-page.mjs';

const P = loadPage('app/database-systems/mvcc/page.js', ['generateSteps', 'predictFor', 'PRESETS', 'interleave', 'INITIAL']);
const c = makeChecker('mvcc');

/* Independent model: no versions, no xmin/xmax — just the committed history.
   A snapshot is "how many commits had happened"; a read replays the committed
   writes up to that point, plus the transaction's own writes. */
function makeModel(level) {
    const commits = [];                // [{ t, writes: Map(row -> value|null) }]
    const initial = new Map(P.INITIAL.map(r => [r.id, r.value]));
    const tx = {};                     // t -> { snapAt, own: Map, status }
    const stateAt = (n) => {
        const s = new Map(initial);
        for (const cm of commits.slice(0, n)) for (const [k, v] of cm.writes) { if (v === null) s.delete(k); else s.set(k, v); }
        return s;
    };
    const view = (t) => {
        const s = stateAt(level === 'RC' ? commits.length : tx[t].snapAt);
        for (const [k, v] of tx[t].own) { if (v === null) s.delete(k); else s.set(k, v); }
        return s;
    };
    const othersActiveWrote = (t, row) => Object.entries(tx).some(([u, x]) => Number(u) !== t && x.status === 'active' && x.own.has(row));
    const committedAfter = (t, row) => commits.slice(tx[t].snapAt).some(cm => cm.writes.has(row));
    return {
        begin: (t) => { tx[t] = { snapAt: commits.length, own: new Map(), status: 'active' }; },
        read: (t, row) => (view(t).has(row) ? view(t).get(row) : null),
        write: (t, row, kind, value) => {
            // returns 'ok' | 'abort' | 'none'
            if (kind === 'insert') {
                const exists = stateAt(commits.length).has(row) || Object.values(tx).some(x => x.status === 'active' && x.own.has(row) && x.own.get(row) !== null)
                    || tx[t].own.has(row) && tx[t].own.get(row) !== null;
                if (exists) { tx[t].status = 'aborted'; return 'abort'; }
                tx[t].own.set(row, value); return 'ok';
            }
            if (!view(t).has(row)) return 'none';
            if (!tx[t].own.has(row) && (othersActiveWrote(t, row) || (level === 'SI' && committedAfter(t, row)))) { tx[t].status = 'aborted'; return 'abort'; }
            if (tx[t].own.has(row) && othersActiveWrote(t, row)) { tx[t].status = 'aborted'; return 'abort'; }
            tx[t].own.set(row, kind === 'delete' ? null : value);
            return 'ok';
        },
        commit: (t) => { commits.push({ t, writes: tx[t].own }); tx[t].status = 'committed'; },
        abort: (t) => { tx[t].status = 'aborted'; },
        tx, stateAt, view, commits,
    };
}

/* Test-side visibility over the page's displayed versions, snapshots and commit log. */
const seesTxn = (x, me, snap) => x === me || snap.includes(x);
const visible = (v, me, snap) => seesTxn(v.xmin, me, snap) && !(v.xmax !== null && seesTxn(v.xmax, me, snap));

function randomWorkload(r) {
    const nT = randInt(r, 2, 3);
    const plan = [];
    let inserted = false;
    for (let t = 1; t <= nT; t++) {
        const s = [{ t, kind: 'begin', row: null, value: null }];
        for (let k = randInt(r, 1, 4); k > 0; k--) {
            const x = r();
            if (x < 0.4) s.push({ t, kind: 'read', row: pick(r, ['A', 'B', 'C']), value: null });
            else if (x < 0.75) s.push({ t, kind: 'update', row: pick(r, ['A', 'B', 'C']), value: randInt(r, 1, 50) * 10 });
            else if (x < 0.88) s.push({ t, kind: 'delete', row: pick(r, ['A', 'B']), value: null });
            else if (!inserted) { inserted = true; s.push({ t, kind: 'insert', row: 'C', value: 300 }); }
        }
        s.push({ t, kind: r() < 0.8 ? 'commit' : 'abort', row: null, value: null });
        plan.push(...s);
    }
    const vac = Array.from({ length: randInt(r, 1, 3) }, () => ({ t: 0, kind: 'vacuum', row: null, value: null }));
    return P.interleave([...plan, ...vac], r);
}

const spread = {};
function check(plan, level, where) {
    const steps = P.generateSteps(plan, level, 'Test.');
    c.runs++;
    scanStrings(steps.map(s => s.explanation), (m) => c.ok(false, `${where}: ${m}`));
    const m = makeModel(level);
    let k = 1;
    // replay: walk the plan alongside the step stream
    for (const op of plan) {
        if (op.kind !== 'vacuum' && op.kind !== 'begin' && m.tx[op.t]?.status !== 'active') continue;
        const s = steps[k];
        if (!s) { c.ok(false, `${where}: ran out of steps`); break; }
        if (op.kind === 'begin') { m.begin(op.t); c.eq(s.event.kind, 'begin', `${where}: begin`); }
        else if (op.kind === 'read') {
            c.eq(s.event.kind, 'read', `${where}: read step`);
            c.eq(s.event.resultValue, m.read(op.t, op.row), `${where} step ${k}: T${op.t} read ${op.row}`);
            c.ok(s.event.checks.filter(x => x.visible).length <= 1, `${where}: two visible versions`);
        } else if (op.kind === 'update' || op.kind === 'delete' || op.kind === 'insert') {
            const expect = m.write(op.t, op.row, op.kind, op.value);
            c.eq(s.event.outcome, expect, `${where} step ${k}: T${op.t} ${op.kind} ${op.row} outcome`);
        } else if (op.kind === 'commit') { m.commit(op.t); c.eq(s.event.kind, 'commit', `${where}: commit`); }
        else if (op.kind === 'abort') { m.abort(op.t); c.eq(s.event.kind, 'abort', `${where}: abort`); }
        else if (op.kind === 'vacuum') {
            c.eq(s.event.kind, 'vacuum-scan', `${where}: vacuum`);
            if (s.garbage.length) { k++; c.eq(steps[k].event.kind, 'vacuum-sweep', `${where}: sweep`); }
        }
        // After every step: every active snapshot-isolation transaction can still
        // read exactly what the model says, from the versions that remain.
        const after = steps[k];
        for (const tx of after.txns) {
            if (tx.status !== 'active' || (level === 'RC')) continue;
            for (const row of ['A', 'B', 'C']) {
                const chain = after.rows.find(rw => rw.id === row)?.versions ?? [];
                const vis = chain.filter(v => visible(v, tx.t, tx.snap));
                c.ok(vis.length <= 1, `${where} step ${k}: two versions visible`);
                c.eq(vis.length ? vis[0].value : null, m.read(tx.t, row), `${where} step ${k}: T${tx.t} would read ${row}`);
            }
        }
        // After a sweep no removable garbage remains.
        if (after.event && after.event.kind === 'vacuum-sweep') {
            for (const rw of after.rows) for (const v of rw.versions) {
                const deadCreator = after.clog[v.xmin] === 'aborted';
                const deadForAll = v.xmax !== null && after.clog[v.xmax] === 'committed'
                    && (level === 'RC' || after.txns.every(tx => tx.status !== 'active' || tx.snap.includes(v.xmax)));
                c.ok(!deadCreator && !deadForAll, `${where} step ${k}: ${v.vid} left behind by vacuum`);
            }
        }
        k++;
    }
    c.ok(steps[steps.length - 1].final === true, `${where}: no final step`);
    c.eq(k, steps.length - 1, `${where}: step count`);
    // final state matches the model's committed state
    const fin = steps[steps.length - 1];
    const allCommitted = fin.clog;
    const committedTx = Object.keys(allCommitted).filter(x => allCommitted[x] === 'committed').map(Number);
    for (const row of ['A', 'B', 'C']) {
        const chain = fin.rows.find(rw => rw.id === row)?.versions ?? [];
        const vis = chain.filter(v => visible(v, -1, committedTx));
        const want = m.stateAt(m.commits.length).get(row) ?? null;
        c.eq(vis.length ? vis[0].value : null, want, `${where}: final ${row}`);
    }

    for (let i = 0; i + 1 < steps.length; i++) {
        const s = steps[i], n = steps[i + 1];
        const p = P.predictFor(s, n);
        if (!p) {
            const e = n.event;
            if (e && (e.kind === 'update' || e.kind === 'delete') && e.outcome !== 'none') {
                const chain = s.rows.find(rw => rw.id === e.row)?.versions ?? [];
                const contested = chain.some(v => (v.xmin !== 0 && v.xmin !== e.t) || (v.xmax !== null && v.xmax !== e.t));
                c.ok(!contested, `${where} step ${i}: missing write prompt on a contested row`);
            }
            continue;
        }
        checkPrompt(c, p, `${where} step ${i}`);
        spread[p.correct] = (spread[p.correct] ?? 0) + 1;
        const e = n.event;
        if (e.kind === 'read') {
            // ground truth: the version the reader's (statement) snapshot sees, using the commit log on screen
            const tx = s.txns.find(x => x.t === e.t);
            const snap = level === 'RC' ? Object.keys(s.clog).filter(x => s.clog[x] === 'committed').map(Number) : tx.snap;
            const chain = s.rows.find(rw => rw.id === e.row).versions;
            const vis = chain.filter(v => visible(v, e.t, snap));
            const truth = vis.length ? `${vis[0].vid} = ${vis[0].value}` : 'No visible version';
            c.eq(p.options[p.correct], truth, `${where} step ${i}: read prompt truth`);
            c.eq(p.options[p.correct], e.resultVid ? `${e.resultVid} = ${e.resultValue}` : 'No visible version', `${where} step ${i}: read prompt vs next`);
        } else {
            c.eq(p.correct, e.outcome === 'ok' ? 0 : 1, `${where} step ${i}: write prompt vs next`);
        }
    }
}

const r = rng(9001);
for (const pre of P.PRESETS) for (const level of ['SI', 'RC']) {
    check(pre.plan, level, `${pre.id}/${level}`);
    for (let k = 0; k < 50; k++) check(P.interleave(pre.plan, r), level, `${pre.id}/${level}#${k}`);
}
for (let k = 0; k < 800; k++) check(randomWorkload(r), k % 2 ? 'RC' : 'SI', `random#${k}`);

// The textbook outcomes the presets are built around.
const outcome = (id, level) => P.generateSteps(P.PRESETS.find(p => p.id === id).plan, level, '');
{
    const si = outcome('snapshot', 'SI').filter(s => s.event?.kind === 'read').map(s => s.event.resultValue);
    const rc = outcome('snapshot', 'RC').filter(s => s.event?.kind === 'read').map(s => s.event.resultValue);
    c.eq(si, [100, 100, null], 'snapshot preset SI reads');
    c.eq(rc, [100, 150, 300], 'snapshot preset RC reads');
    c.ok(outcome('conflict', 'SI').some(s => s.event?.outcome === 'abort'), 'first-committer-wins aborts under SI');
    c.ok(!outcome('conflict', 'RC').some(s => s.event?.outcome === 'abort'), 'RC lets the second writer through');
}
console.log('correct-option index spread:', JSON.stringify(spread));
process.exitCode = c.report() ? 1 : 0;
