/* Producer-Consumer: an independent semaphore model replays each schedule;
   checks semaphore values, the buffer, FIFO delivery, the conservation
   invariant, mutual exclusion, deadlock only in the buggy order, and the
   wait/signal prompts. */
const { loadPage, check, cleanStrings, checkPrompt, positionTracker, rng, summary } = require('./harness.cjs');

const { generateSteps, predictFor, PRESETS, quizQuestions } = loadPage('operating-systems/producer-consumer',
    ['generateSteps', 'predictFor', 'PRESETS', 'quizQuestions']);

const PROD = ['W:empty', 'W:mutex', 'put', 'S:mutex', 'S:full'];
const PROD_BUG = ['W:mutex', 'W:empty', 'put', 'S:mutex', 'S:full'];
const CONS = ['W:full', 'W:mutex', 'take', 'S:mutex', 'S:empty'];

/* Model: counting semaphores with FIFO queues; a signal with sleepers hands
   the unit to the first sleeper, which finishes its wait. */
function model(cfg) {
    const n = cfg.actors.length;
    const progs = cfg.actors.map(a => (a[0] === 'P' ? (cfg.bug ? PROD_BUG : PROD) : CONS));
    const st = { sem: { empty: cfg.size, full: 0, mutex: 1 }, q: { empty: [], full: [], mutex: [] }, pc: Array(n).fill(0), asleep: Array(n).fill(false), buf: [], next: 1, got: [] };
    const exec = (i) => {
        const op = progs[i][st.pc[i]];
        const out = { op };
        const [kind, s] = op.split(':');
        const step = (j) => { st.pc[j] = (st.pc[j] + 1) % 5; };
        if (kind === 'W') {
            if (st.sem[s] > 0) { st.sem[s]--; step(i); out.blocked = false; }
            else { st.asleep[i] = true; st.q[s].push(i); out.blocked = true; }
        } else if (kind === 'S') {
            if (st.q[s].length) { const w = st.q[s].shift(); st.asleep[w] = false; step(w); out.woke = w; } else st.sem[s]++;
            step(i);
        } else if (op === 'put') { st.buf.push(st.next++); step(i); }
        else { st.got.push(st.buf.shift()); step(i); }
        return out;
    };
    return { st, exec, progs, n };
}

const tracker = positionTracker();
let runs = 0, prompts = 0, deadlocks = 0;
const kinds = { wait: 0, signal: 0 };

function runCase(cfg, label) {
    runs++;
    const steps = generateSteps(cfg);
    const last = steps[steps.length - 1];
    const m = model(cfg);
    let k = 0;
    const picks = cfg.picks.map(a => cfg.actors.indexOf(a));
    let modelDeadlock = false;
    for (const e of last.timeline) {
        const want = picks[k++];
        let actor = null;
        for (let d = 0; d < m.n; d++) { const i = (want + d) % m.n; if (!m.st.asleep[i]) { actor = i; break; } }
        check(actor === e.actor, `${label}: scheduler choice`, { want, actor, e });
        m.exec(e.actor);
    }
    // After the timeline: either picks ran out, or nobody can run.
    if (k < picks.length) modelDeadlock = m.st.asleep.every(Boolean);
    check((last.phase === 'deadlock') === modelDeadlock, `${label}: deadlock detection`, { phase: last.phase, k, picks: picks.length });
    if (last.phase === 'deadlock') deadlocks++;
    if (!cfg.bug) check(last.phase !== 'deadlock', `${label}: correct order must never deadlock`);
    check(JSON.stringify(last.sems.empty.value) === JSON.stringify(m.st.sem.empty) && last.sems.full.value === m.st.sem.full && last.sems.mutex.value === m.st.sem.mutex, `${label}: semaphore values`);
    const bufItems = last.buffer.filter(Boolean).map(b => b.item).sort((a, b) => a - b);
    check(JSON.stringify(bufItems) === JSON.stringify([...m.st.buf].sort((a, b) => a - b)), `${label}: buffer contents`);
    // FIFO delivery: items are taken in the order they were made.
    const taken = last.timeline.filter(e => e.op === 'take').map(e => e.item);
    check(JSON.stringify(taken) === JSON.stringify(m.st.got), `${label}: delivery order`, { taken, model: m.st.got });
    taken.forEach((x, i) => check(x === i + 1, `${label}: not FIFO`, taken));

    steps.forEach((s, i) => {
        cleanStrings(s.explanation, `${label} step ${i}`);
        const items = s.buffer.filter(Boolean).length;
        check(items >= 0 && items <= s.size, `${label}: buffer overflow @${i}`);
        // Conservation: empty + full + threads between their two counting calls = N.
        const between = s.actors.filter((a, j) => {
            const prog = a.kind === 'consumer' ? CONS : cfg.bug ? PROD_BUG : PROD;
            const first = prog.indexOf(a.kind === 'consumer' ? 'W:full' : 'W:empty');
            const lastOp = prog.indexOf(a.kind === 'consumer' ? 'S:empty' : 'S:full');
            const passed = a.pc > first || (a.pc === first && false);
            return a.state !== 'blocked' ? passed && a.pc <= lastOp : a.pc > first && a.pc <= lastOp;
        }).length;
        check(s.sems.empty.value + s.sems.full.value + between === s.size, `${label}: conservation @${i}`, { e: s.sems.empty.value, f: s.sems.full.value, between });
        // Mutual exclusion on the buffer.
        const inside = s.actors.filter(a => {
            const prog = a.kind === 'consumer' ? CONS : cfg.bug ? PROD_BUG : PROD;
            return a.pc > prog.indexOf('W:mutex') && a.pc <= prog.indexOf('S:mutex');
        }).length;
        check(inside <= 1, `${label}: two threads inside the buffer @${i}`);
        check(s.sems.mutex.value + inside === 1, `${label}: mutex value inconsistent @${i}`);
    });

    for (let i = 0; i + 1 < steps.length; i++) {
        const s = steps[i], nx = steps[i + 1];
        const p = predictFor(s, nx);
        const up = s.upcoming;
        const expect = up && nx.phase === 'exec' && (up.op.op === 'wait' || up.op.op === 'signal');
        check(Boolean(p) === Boolean(expect), `${label}: prompt presence @${i}`);
        if (!p) continue;
        prompts++;
        kinds[up.op.op]++;
        tracker.add(p);
        checkPrompt(p, `${label} prompt@${i}`);
        const truthBad = up.op.op === 'wait' ? s.sems[up.op.sem].value === 0 : s.sems[up.op.sem].queue.length > 0;
        const badIdx = p.options.findIndex(o => /sleep|wakes/.test(o));
        check(badIdx >= 0, `${label}: no hazard option`, p.options);
        check((p.correct === badIdx) === truthBad, `${label}: prompt vs ground truth`, { up, p });
        const nextBad = up.op.op === 'wait' ? Boolean(nx.event.blocked) : nx.event.woke !== undefined;
        check((p.correct === badIdx) === nextBad, `${label}: prompt vs next step`);
    }
}

// Scenario claims.
{
    const end = (p) => { const s = generateSteps(p); return s[s.length - 1]; };
    check(end(PRESETS[3]).phase === 'deadlock', 'Swapped waits preset deadlocks');
    PRESETS.slice(0, 3).forEach(p => check(end(p).phase === 'done', `${p.name} finishes`));
    const fp = generateSteps(PRESETS[0]);
    check(fp.some(s => s.event && s.event.blocked && s.event.sem === 'empty'), 'Fast producer blocks on empty');
    const fc = generateSteps(PRESETS[1]);
    check(fc.some(s => s.event && s.event.blocked && s.event.sem === 'full'), 'Fast consumer blocks on full');
    const two = generateSteps(PRESETS[2]);
    check(two.some(s => s.event && s.event.blocked && s.event.sem === 'mutex'), 'Two of each shows mutex contention');
}

PRESETS.forEach(p => [2, 3, 4, 5].forEach(size => runCase({ ...p, size }, `${p.name}/N${size}`)));
const r = rng(4096);
for (let k = 0; k < 400; k++) {
    const roster = r.pick([['P1', 'C1'], ['P1', 'P2', 'C1'], ['P1', 'C1', 'C2'], ['P1', 'P2', 'C1', 'C2']]);
    const picks = Array.from({ length: r.int(0, 40) }, () => r.pick(roster));
    runCase({ name: 'r', actors: roster, size: r.int(1, 5), bug: r() < 0.3, picks }, `rand${k}`);
}

check(quizQuestions.length === 3, 'quiz must have 3 questions');
process.exitCode = summary('producer-consumer', `${runs} runs (${deadlocks} deadlocked, all in the swapped-waits variant), ${prompts} prompts ${JSON.stringify(kinds)}, ${tracker.report()}`) ? 1 : 0;
