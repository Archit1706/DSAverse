/* Banker's algorithm: safety check and request outcome vs an independent
   implementation, validity of every safe sequence, textbook answers, and the
   "can this process finish with Work?" prompt. */
const { loadPage, check, cleanStrings, checkPrompt, positionTracker, rng, summary } = require('./harness.cjs');

const { generateSteps, predictFor, PRESETS, REQUESTS, quizQuestions } = loadPage('operating-systems/bankers-algorithm',
    ['generateSteps', 'predictFor', 'PRESETS', 'REQUESTS', 'quizQuestions']);

const le = (a, b) => a.every((x, j) => x <= b[j]);

/* Independent: the textbook "for i in range(n)" pass loop. */
function safety(avail, alloc, need) {
    const work = [...avail];
    const fin = alloc.map(() => false);
    const seq = [];
    for (;;) {
        let moved = false;
        for (let i = 0; i < alloc.length; i++) {
            if (!fin[i] && le(need[i], work)) {
                for (let j = 0; j < work.length; j++) work[j] += alloc[i][j];
                fin[i] = true; seq.push(i); moved = true;
            }
        }
        if (!moved) break;
    }
    return { safe: fin.every(Boolean), seq };
}

function reference(state, mode, req) {
    const alloc = state.alloc.map(r => [...r]);
    const need = state.max.map((r, i) => r.map((x, j) => x - alloc[i][j]));
    const avail = state.total.map((t, j) => t - alloc.reduce((s, r) => s + r[j], 0));
    if (mode === 'safety') { const r = safety(avail, alloc, need); return { outcome: r.safe ? 'safe' : 'unsafe', seq: r.seq }; }
    const { pid, vec } = req;
    if (!le(vec, need[pid])) return { outcome: 'error' };
    if (!le(vec, avail)) return { outcome: 'wait' };
    vec.forEach((x, j) => { avail[j] -= x; alloc[pid][j] += x; need[pid][j] -= x; });
    const r = safety(avail, alloc, need);
    return { outcome: r.safe ? 'granted' : 'refused', seq: r.seq };
}

const tracker = positionTracker();
let runs = 0, prompts = 0;
const outcomes = {};

function runCase(state, mode, req, label) {
    runs++;
    const steps = generateSteps(state, mode, req);
    const ref = reference(state, mode, req);
    const last = steps[steps.length - 1];
    outcomes[last.outcome] = (outcomes[last.outcome] || 0) + 1;
    check(last.outcome === ref.outcome, `${label}: outcome`, { got: last.outcome, want: ref.outcome, state, req });
    if (ref.seq && (ref.outcome === 'safe' || ref.outcome === 'granted')) {
        check(JSON.stringify(last.sequence) === JSON.stringify(ref.seq), `${label}: safe sequence`, { got: last.sequence, want: ref.seq });
    }
    // Any sequence the page reports must actually be executable from Available.
    const init = steps.find(s => s.phase === 'init');
    if (init && last.sequence.length) {
        const work = [...init.work];
        last.sequence.forEach(i => {
            check(le(init.need[i], work), `${label}: reported sequence not executable`, { i, work });
            init.alloc[i].forEach((x, j) => { work[j] += x; });
        });
    }
    // Request rollback on refusal restores the original matrices.
    if (last.outcome === 'refused') {
        check(JSON.stringify(last.alloc) === JSON.stringify(state.alloc), `${label}: refused request not rolled back`);
    }
    steps.forEach((s, i) => {
        cleanStrings(s.explanation, `${label} step ${i}`);
        s.need.forEach((row, r) => row.forEach((x, j) => check(x === s.max[r][j] - s.alloc[r][j], `${label}: Need != Max - Alloc @${i}`)));
    });

    for (let i = 0; i + 1 < steps.length; i++) {
        const s = steps[i], nx = steps[i + 1];
        const p = predictFor(s, nx);
        if (s.phase === 'consider') check(p !== null, `${label}: consider without prompt`);
        if (!p) continue;
        prompts++;
        tracker.add(p);
        checkPrompt(p, `${label} prompt@${i}`);
        const truth = le(s.need[s.current], s.work);
        const ans = p.options[p.correct].startsWith('Yes');
        check(ans === truth, `${label}: prompt vs ground truth`, { need: s.need[s.current], work: s.work });
        check(nx.current === s.current && ans === nx.canFinish, `${label}: prompt vs next step`);
        if (truth) check(nx.sequence[nx.sequence.length - 1] === s.current, `${label}: finished process not appended`);
    }
}

// Textbook answers.
{
    const tb = PRESETS[0];
    const s = generateSteps(tb, 'safety', null);
    const last = s[s.length - 1];
    check(last.outcome === 'safe' && last.sequence.join() === '1,3,4,0,2', 'textbook: safe with P1,P3,P4,P0,P2', last.sequence);
    check(JSON.stringify(s[0].avail) === '[3,3,2]', 'textbook Available = (3,3,2)', s[0].avail);
    const un = generateSteps(PRESETS[1], 'safety', null);
    check(un[un.length - 1].outcome === 'unsafe', 'unsafe preset is unsafe');
    const want = ['granted', 'refused', 'wait', 'error'];
    REQUESTS.forEach((r, k) => {
        const st = generateSteps(tb, 'request', { pid: r.pid, vec: r.vec });
        check(st[st.length - 1].outcome === want[k], `request preset ${r.name} -> ${want[k]}`, st[st.length - 1].outcome);
    });
}

PRESETS.forEach(pr => {
    runCase(pr, 'safety', null, `${pr.name}/safety`);
    REQUESTS.forEach(r => runCase(pr, 'request', { pid: r.pid, vec: r.vec }, `${pr.name}/${r.name}`));
});

const rnd = rng(31337);
for (let k = 0; k < 500; k++) {
    const n = rnd.int(2, 6), m = 3;
    const total = Array.from({ length: m }, () => rnd.int(3, 12));
    const max = Array.from({ length: n }, () => total.map(t => rnd.int(0, t)));
    const left = [...total];
    const alloc = max.map(row => row.map((x, j) => { const a = Math.min(left[j], rnd.int(0, x)); left[j] -= a; return a; }));
    const state = { name: 'r', total, alloc, max };
    runCase(state, 'safety', null, `rand${k}/safety`);
    const pid = rnd.int(0, n - 1);
    // Half the requests stay within Need, so grant/refuse paths get exercised, not just errors.
    const need = max[pid].map((x, j) => x - alloc[pid][j]);
    const reqVec = rnd() < 0.5 ? need.map(x => rnd.int(0, x)) : Array.from({ length: m }, () => rnd.int(0, 4));
    runCase(state, 'request', { pid, vec: reqVec }, `rand${k}/request`);
}

check(quizQuestions.length === 3, 'quiz must have 3 questions');
process.exitCode = summary('bankers-algorithm', `${runs} runs, ${prompts} prompts, outcomes ${JSON.stringify(outcomes)}, ${tracker.report()}`) ? 1 : 0;
