/* Dining Philosophers: an independent model replays each schedule; checks
   fork exclusivity, that eaters hold both forks, deadlock detection, that
   resource ordering never deadlocks, and both pick-up prompts. */
const { loadPage, check, cleanStrings, checkPrompt, positionTracker, rng, summary } = require('./harness.cjs');

const { generateSteps, predictFor, PRESETS, quizQuestions } = loadPage('operating-systems/dining-philosophers',
    ['generateSteps', 'predictFor', 'PRESETS', 'quizQuestions']);

const N = 5;
const forksOf = (i, mode) => {
    const l = i, r = (i % N) + 1;
    return mode === 'naive' ? [l, r] : [Math.min(l, r), Math.max(l, r)];
};

function model(mode) {
    const st = { pc: Array(N + 1).fill(0), wait: Array(N + 1).fill(null), hold: Array(N + 1).fill(null), q: Array.from({ length: N + 1 }, () => []), meals: Array(N + 1).fill(0) };
    const give = (f) => {
        st.hold[f] = null;
        if (st.q[f].length) { const w = st.q[f].shift(); st.hold[f] = w; st.wait[w] = null; st.pc[w]++; }
    };
    const exec = (i) => {
        const [a, b] = forksOf(i, mode);
        const pc = st.pc[i];
        if (pc === 0 || pc === 1) {
            const f = pc === 0 ? a : b;
            if (st.hold[f] === null) { st.hold[f] = i; st.pc[i]++; return { fork: f, blocked: false }; }
            st.wait[i] = f; st.q[f].push(i); return { fork: f, blocked: true };
        }
        if (pc === 2) { st.meals[i]++; st.pc[i]++; return { eat: true }; }
        give(b); give(a); st.pc[i] = 0; return { release: true };
    };
    return { st, exec };
}

const tracker = positionTracker();
let runs = 0, prompts = 0;
const deadlocks = { naive: 0, ordering: 0 };

function runCase(mode, picks, label) {
    runs++;
    const steps = generateSteps(mode, picks);
    const last = steps[steps.length - 1];
    const m = model(mode);
    let k = 0;
    for (const e of last.timeline) {
        const want = picks[k++];
        let actor = null;
        for (let d = 0; d < N; d++) { const i = ((want - 1 + d) % N) + 1; if (m.st.wait[i] === null) { actor = i; break; } }
        check(actor === e.actor, `${label}: scheduler choice`, { want, actor, e });
        const out = m.exec(e.actor);
        if ('fork' in out) check(out.fork === e.fork && out.blocked === e.blocked, `${label}: pick outcome`, { out, e });
    }
    const modelDead = k < picks.length && [1, 2, 3, 4, 5].every(i => m.st.wait[i] !== null);
    check((last.phase === 'deadlock') === modelDead, `${label}: deadlock detection`);
    if (last.phase === 'deadlock') {
        deadlocks[mode]++;
        // The reported cycle really is a cycle of waits.
        last.cycle.forEach((x, j) => check(last.holder[last.phil[x].waiting] === last.cycle[(j + 1) % last.cycle.length], `${label}: bad cycle`, last.cycle));
    }
    if (mode === 'ordering') check(last.phase !== 'deadlock', `${label}: resource ordering deadlocked`, picks);
    check(JSON.stringify(last.phil.slice(1).map(p => p.meals)) === JSON.stringify(m.st.meals.slice(1)), `${label}: meal counts`);

    steps.forEach((s, i) => {
        cleanStrings(s.explanation, `${label} step ${i}`);
        // A philosopher about to eat or eating holds both its forks.
        [1, 2, 3, 4, 5].forEach(p => {
            const [a, b] = forksOf(p, mode);
            if (s.phil[p].pc >= 2) check(s.holder[a] === p && s.holder[b] === p, `${label}: eater without both forks @${i}`);
            const held = [1, 2, 3, 4, 5].filter(f => s.holder[f] === p);
            held.forEach(f => check(f === a || f === b, `${label}: holds a non-adjacent fork @${i}`));
        });
    });

    for (let i = 0; i + 1 < steps.length; i++) {
        const s = steps[i], nx = steps[i + 1];
        const p = predictFor(s, nx);
        const up = s.upcoming;
        const expect = up && nx.phase === 'exec' && (up.action === 'pick1' || up.action === 'pick2');
        check(Boolean(p) === Boolean(expect), `${label}: prompt presence @${i}`);
        if (!p) continue;
        prompts++;
        tracker.add(p);
        checkPrompt(p, `${label} prompt@${i}`);
        const [a, b] = forksOf(up.actor, mode);
        const f = up.action === 'pick1' ? a : b;
        const truth = `${s.holder[f] === null ? 'Takes' : 'Waits for'} fork ${f}`;
        check(p.options[p.correct] === truth, `${label}: prompt vs ground truth`, { truth, p });
        check(p.options[p.correct] === `${nx.event.blocked ? 'Waits for' : 'Takes'} fork ${nx.event.fork}`, `${label}: prompt vs next step`);
        check(p.options.length === (up.action === 'pick1' ? 4 : 2), `${label}: option count`);
    }
}

// Scenario claims.
{
    const end = (mode, picks) => { const s = generateSteps(mode, picks); return s[s.length - 1]; };
    const grab = PRESETS[0].picks;
    check(end('naive', grab).phase === 'deadlock', 'naive + everyone grabs = deadlock');
    const ord = end('ordering', grab);
    check(ord.phase === 'done', 'ordering + everyone grabs completes');
    check(ord.phil.slice(1).every(p => p.meals >= 1), 'ordering: everyone eats at least once on the grab schedule', ord.phil.map(p => p.meals));
    check(end('naive', PRESETS[1].picks).phase === 'done' && end('naive', PRESETS[1].picks).phil.slice(1).every(p => p.meals === 1), 'taking turns: everyone eats once, no deadlock');
}

['naive', 'ordering'].forEach(mode => PRESETS.forEach(p => runCase(mode, p.picks, `${mode}/${p.name}`)));
const r = rng(1965);
for (let k = 0; k < 500; k++) {
    const picks = Array.from({ length: r.int(0, 60) }, () => r.int(1, N));
    ['naive', 'ordering'].forEach(mode => runCase(mode, picks, `rand${k}/${mode}`));
}

check(quizQuestions.length === 3, 'quiz must have 3 questions');
process.exitCode = summary('dining-philosophers', `${runs} runs, deadlocks ${JSON.stringify(deadlocks)}, ${prompts} prompts, ${tracker.report()}`) ? 1 : 0;
