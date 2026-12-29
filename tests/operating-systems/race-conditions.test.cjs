/* Race Conditions: an independent interpreter replays every schedule, checks
   final values, the stale / lost flags, mutual exclusion under the mutex, the
   scheduler's pick rule, and all three prompt kinds. */
const { loadPage, check, cleanStrings, checkPrompt, positionTracker, rng, summary } = require('./harness.cjs');

const { generateSteps, predictFor, ALL_PATTERNS, PRESETS, quizQuestions } = loadPage('operating-systems/race-conditions',
    ['generateSteps', 'predictFor', 'ALL_PATTERNS', 'PRESETS', 'quizQuestions']);

const PROG = { none: ['load', 'add', 'store'], mutex: ['lock', 'load', 'add', 'store', 'unlock'], atomic: ['faa'] };

/* Independent model. Versions count stores: a store loses an update when the
   memory version moved on after this thread's load. */
function model(mode) {
    const prog = PROG[mode];
    const st = {
        mem: 0, version: 0, lock: null, queue: [],
        t: [0, 1].map(() => ({ pc: 0, reg: null, loadVer: null, asleep: false })),
    };
    const done = (i) => st.t[i].pc >= prog.length;
    const canRun = (i) => !done(i) && !st.t[i].asleep;
    const exec = (i) => {
        const th = st.t[i], o = st.t[1 - i];
        const op = prog[th.pc];
        const out = { op };
        if (op === 'load') {
            // stale: the other thread has loaded but not stored yet
            out.stale = o.loadVer !== null && o.pc <= prog.indexOf('store') && o.pc > prog.indexOf('load');
            th.reg = st.mem; th.loadVer = st.version; th.pc++;
        } else if (op === 'add') { th.reg++; th.pc++; }
        else if (op === 'store') { out.lost = st.version !== th.loadVer; st.mem = th.reg; st.version++; th.pc++; }
        else if (op === 'lock') {
            if (st.lock === null) { st.lock = i; th.pc++; out.blocked = false; }
            else { th.asleep = true; st.queue.push(i); out.blocked = true; }
        } else if (op === 'unlock') {
            th.pc++;
            if (st.queue.length) { const w = st.queue.shift(); st.lock = w; st.t[w].asleep = false; st.t[w].pc++; } else st.lock = null;
        } else { st.mem++; st.version++; th.pc++; }
        return out;
    };
    return { st, exec, canRun, done, prog };
}

const tracker = positionTracker();
let runs = 0, prompts = 0;
const kinds = { load: 0, store: 0, lock: 0 };

function runCase(mode, picks, label) {
    runs++;
    const steps = generateSteps(mode, picks);
    const last = steps[steps.length - 1];
    check(last.phase === 'done', `${label}: no done step`);
    const m = model(mode);
    let k = 0;
    // Replay the generator's timeline in the model, checking the pick rule.
    last.timeline.forEach((e, j) => {
        let want;
        if (k < picks.length) { want = m.canRun(picks[k]) ? picks[k] : 1 - picks[k]; k++; }
        else want = m.canRun(0) ? 0 : 1;
        check(e.actor === want, `${label}: scheduler ran the wrong thread at ${j}`, { e, want });
        const out = m.exec(e.actor);
        check(out.op === e.op, `${label}: op mismatch at ${j}`);
        if ('stale' in out) check(Boolean(e.stale) === out.stale, `${label}: stale flag at ${j}`, { e, out });
        if ('lost' in out) check(Boolean(e.lost) === out.lost, `${label}: lost flag at ${j}`, { e, out });
        if ('blocked' in out) check(Boolean(e.blocked) === out.blocked, `${label}: blocked flag at ${j}`);
    });
    check(m.done(0) && m.done(1), `${label}: model threads not finished after timeline`);
    check(last.result === m.st.mem, `${label}: final value`, { got: last.result, want: m.st.mem });
    if (mode !== 'none') check(last.result === 2, `${label}: ${mode} must always give 2`, last.result);
    else check(last.result === 1 || last.result === 2, `${label}: no-lock result out of range`);

    steps.forEach((s, i) => {
        cleanStrings(s.explanation, `${label} step ${i}`);
        if (mode === 'mutex') {
            // inside the critical section = past lock, not yet past unlock
            const inside = s.threads.filter(t => t.pc >= 1 && t.pc <= 4 && t.state !== 'blocked').length;
            check(inside <= 1, `${label}: two threads in the critical section @${i}`, s.threads);
            if (inside === 1) check(s.lock !== null, `${label}: inside without holding the lock @${i}`);
        }
    });

    // Prompts: ground truth from a model replayed to this step.
    for (let i = 0; i + 1 < steps.length; i++) {
        const s = steps[i], nx = steps[i + 1];
        const p = predictFor(s, nx);
        const up = s.upcoming;
        const expectPrompt = up && ((mode === 'none' && (up.op === 'load' || up.op === 'store')) || up.op === 'lock');
        check(Boolean(p) === Boolean(expectPrompt), `${label}: prompt presence @${i}`, { up, mode });
        if (!p) continue;
        prompts++;
        kinds[up.op]++;
        tracker.add(p);
        checkPrompt(p, `${label} prompt@${i}`);
        const mm = model(mode);
        s.timeline.forEach(e => mm.exec(e.actor));
        const out = mm.exec(up.actor);
        const truthBad = out.stale ?? out.lost ?? out.blocked;
        // The "bad" option is the one naming the hazard (stale / lost / blocks).
        const badIdx = p.options.findIndex(o => /Stale|lost|blocks/.test(o));
        check(badIdx >= 0, `${label}: no hazard option`, p.options);
        check((p.correct === badIdx) === Boolean(truthBad), `${label}: prompt vs model`, { up, out, p });
        const nextBad = up.op === 'load' ? nx.event.stale : up.op === 'store' ? nx.event.lost : nx.event.blocked;
        check((p.correct === badIdx) === Boolean(nextBad), `${label}: prompt vs next step`);
        check(nx.event.actor === up.actor && nx.event.op === up.op, `${label}: upcoming != what ran`);
    }
}

// The headline numbers.
{
    const results = ALL_PATTERNS.map(pt => { const s = generateSteps('none', pt); return s[s.length - 1].result; });
    check(ALL_PATTERNS.length === 20, '20 interleavings');
    check(results.filter(r => r === 2).length === 2, 'exactly 2 of 20 are correct without a lock', results);
    const serial = ALL_PATTERNS.filter((pt, i) => results[i] === 2).map(pt => pt.join(''));
    check(serial.includes('000111') && serial.includes('111000'), 'the correct ones are the serial schedules', serial);
    const r = (mode, n) => { const s = generateSteps(mode, PRESETS[n].picks); return s[s.length - 1].result; };
    check(r('none', 0) === 2 && r('none', 1) === 1 && r('none', 2) === 1, 'preset results 2,1,1');
}

['none', 'mutex', 'atomic'].forEach(mode => {
    ALL_PATTERNS.forEach((pt, i) => runCase(mode, pt, `${mode}/pattern${i}`));
    PRESETS.forEach(pr => runCase(mode, pr.picks, `${mode}/${pr.name}`));
});
const rnd = rng(8080);
for (let k = 0; k < 300; k++) {
    const len = rnd.int(0, 14);
    const picks = Array.from({ length: len }, () => rnd.int(0, 1));
    ['none', 'mutex', 'atomic'].forEach(mode => runCase(mode, picks, `rand${k}/${mode}`));
}

check(quizQuestions.length === 3, 'quiz must have 3 questions');
process.exitCode = summary('race-conditions', `${runs} runs, ${prompts} prompts ${JSON.stringify(kinds)}, ${tracker.report()}`) ? 1 : 0;
