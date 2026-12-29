import { loadPage, rng, makeChecker, scanStrings, checkPrompt } from './load-page.mjs';

const P = loadPage('app/database-systems/write-ahead-logging/page.js', ['generateSteps', 'predictFor', 'PRESETS', 'randomPlan', 'INITIAL', 'PAGES']);
const c = makeChecker('write-ahead-logging');

const spread = {};
function check(plan, where) {
    const steps = P.generateSteps(plan, 'Test.');
    c.runs++;
    scanStrings(steps.map(s => s.explanation), (m) => c.ok(false, `${where}: ${m}`));

    // Independent model of what must survive: committed transactions' updates, in order.
    const committed = new Set(plan.filter(o => o.kind === 'commit').map(o => o.t));
    const expect = { ...P.INITIAL };
    for (const o of plan) if (o.kind === 'update' && committed.has(o.t)) expect[o.page] = o.value;

    const last = steps[steps.length - 1];
    c.eq(last.kind, 'final', `${where}: last step`);
    c.eq(Object.fromEntries(last.disk.map(p => [p.page, p.value])), expect, `${where}: recovered state`);

    let crash = null;
    for (const [i, s] of steps.entries()) {
        // WAL: a page on disk never carries a pageLSN beyond the flushed log (until the final flush, which flushes both)
        for (const p of s.disk) c.ok(p.lsn <= s.flushedLSN, `${where} step ${i}: disk page ${p.page} pageLSN ${p.lsn} > flushed ${s.flushedLSN}`);
        if (s.kind === 'commit') {
            const rec = s.log[s.log.length - 1];
            c.ok(rec.type === 'COMMIT' && rec.onDisk, `${where} step ${i}: commit not forced`);
        }
        if (s.kind === 'crash') crash = s;
    }
    c.ok(crash, `${where}: no crash`);

    // Losers: transactions with an UPDATE on disk and no COMMIT on disk.
    const diskLog = crash.log;
    const win = new Set(diskLog.filter(r => r.type === 'COMMIT').map(r => r.t));
    const losers = new Set(diskLog.filter(r => r.type === 'UPDATE' && !win.has(r.t)).map(r => r.t));
    const analysis = steps.find(s => s.kind === 'analysis');
    c.eq(analysis.txns.filter(x => x.role === 'loser').map(x => x.t).sort(), [...losers].sort(), `${where}: losers`);
    // Every commit in the plan is on disk (forced), so winners == committed.
    c.eq([...win].sort(), [...committed].sort(), `${where}: winners`);

    // Redo decisions from the disk pageLSNs at the crash.
    const lsn = Object.fromEntries(crash.disk.map(p => [p.page, p.lsn]));
    const redo = steps.filter(s => s.kind === 'redo');
    const ups = diskLog.filter(r => r.type === 'UPDATE');
    c.eq(redo.length, ups.length, `${where}: redo covers every update`);
    ups.forEach((r, k) => {
        const want = r.lsn > lsn[r.page] ? 'redo' : 'skip';
        if (want === 'redo') lsn[r.page] = r.lsn;
        c.eq(redo[k]?.decision, want, `${where}: redo decision LSN ${r.lsn}`);
    });
    // Undo: exactly the loser updates on disk, newest first.
    const undo = steps.filter(s => s.kind === 'undo').map(s => s.undone);
    c.eq(undo, ups.filter(r => losers.has(r.t)).map(r => r.lsn).sort((a, b) => b - a), `${where}: undo order`);

    for (let i = 0; i + 1 < steps.length; i++) {
        const s = steps[i], n = steps[i + 1];
        const p = P.predictFor(s, n);
        const owed = n.kind === 'force' || (n.kind === 'write' && s.kind !== 'force') || n.kind === 'redo';
        if (owed) c.ok(Boolean(p), `${where} step ${i}: missing prompt before ${n.kind}`);
        if (!p) continue;
        checkPrompt(c, p, `${where} step ${i}`);
        spread[p.correct] = (spread[p.correct] ?? 0) + 1;
        if (n.kind === 'force' || n.kind === 'write') {
            const page = s.buffer.find(x => x.page === n.focus.page);
            const truth = page.lsn > s.flushedLSN ? 1 : 0;
            c.eq(p.correct, truth, `${where} step ${i}: flush truth`);
            c.eq(p.correct, n.kind === 'force' ? 1 : 0, `${where} step ${i}: flush vs next`);
        } else if (n.kind === 'redo') {
            const rec = s.log.find(r => r.lsn === n.focus.lsn);
            const page = s.buffer.find(x => x.page === rec.page);
            c.eq(p.correct, rec.lsn > page.lsn ? 0 : 1, `${where} step ${i}: redo truth`);
            c.eq(p.correct, n.decision === 'redo' ? 0 : 1, `${where} step ${i}: redo vs next`);
        } else if (n.kind === 'undo') {
            const opts = p.options.map(o => Number(/LSN (\d+)/.exec(o)[1]));
            c.eq(opts[p.correct], Math.max(...opts), `${where} step ${i}: undo truth (newest first)`);
            c.eq(opts[p.correct], n.undone, `${where} step ${i}: undo vs next`);
        } else c.ok(false, `${where} step ${i}: unexpected prompt before ${n.kind}`);
    }
}

for (const pre of P.PRESETS) check(pre.plan, pre.id);
const r = rng(31337);
for (let k = 0; k < 1500; k++) check(P.randomPlan(r), `random#${k}`);

// The presets show what they claim.
const steal = P.generateSteps(P.PRESETS[0].plan, '');
c.ok(steal.some(s => s.kind === 'redo' && s.decision === 'redo') && steal.some(s => s.kind === 'redo' && s.decision === 'skip'), 'steal preset has both redo decisions');
c.ok(steal.some(s => s.kind === 'force'), 'steal preset forces the log');
const three = P.generateSteps(P.PRESETS[2].plan, '');
c.ok(three.some((s, i) => s.kind === 'write' && three[i - 1].kind !== 'force'), 'three preset has a write with no force needed');
c.ok(three.find(s => s.kind === 'crash').lost.length > 0, 'three preset loses a log tail');
console.log('correct-option index spread:', JSON.stringify(spread));
process.exitCode = c.report() ? 1 : 0;
