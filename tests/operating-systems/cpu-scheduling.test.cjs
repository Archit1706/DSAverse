/* CPU Scheduling: generator vs an independent unit-tick simulator, and the
   "which process is dispatched next" prompt vs ground truth and the next step. */
const { loadPage, check, cleanStrings, checkPrompt, positionTracker, rng, summary } = require('./harness.cjs');

const { generateSteps, predictFor, PRESETS, quizQuestions } = loadPage('operating-systems/cpu-scheduling',
    ['generateSteps', 'predictFor', 'PRESETS', 'quizQuestions']);

const ALGOS = ['fcfs', 'sjf', 'srtf', 'priority'];

/* Independent reference: advance one time unit at a time. Non-preemptive
   policies only choose when the CPU is free; SRTF re-chooses every tick, which
   is equivalent to re-choosing at arrivals because between arrivals the
   running process only gets shorter. */
function reference(procs, algo) {
    const n = procs.length;
    const rem = procs.map(p => p.burst);
    const done = Array(n).fill(null);
    const first = Array(n).fill(null);
    let t = 0, cur = null, guard = 0;
    const timeline = [];
    const better = (i, j) => {          // is i strictly preferred over j?
        const k = (x) => {
            const p = procs[x];
            if (algo === 'fcfs') return [p.arrival, x];
            if (algo === 'sjf') return [p.burst, p.arrival, x];
            if (algo === 'srtf') return [rem[x], x === cur ? 0 : 1, p.arrival, x];
            return [p.priority, p.arrival, x];
        };
        const a = k(i), b = k(j);
        for (let z = 0; z < a.length; z++) if (a[z] !== b[z]) return a[z] < b[z];
        return false;
    };
    while (done.some(d => d === null) && guard++ < 10000) {
        const ready = [];
        for (let i = 0; i < n; i++) if (done[i] === null && procs[i].arrival <= t) ready.push(i);
        if (algo !== 'srtf' && cur !== null) {
            // keep running
        } else if (ready.length === 0) {
            cur = null;
        } else {
            let best = ready[0];
            for (const i of ready) if (better(i, best)) best = i;
            cur = best;
        }
        if (cur === null) { timeline.push(null); t++; continue; }
        if (first[cur] === null) first[cur] = t;
        timeline.push(cur);
        rem[cur]--;
        t++;
        if (rem[cur] === 0) { done[cur] = t; cur = null; }
    }
    return { done, first, timeline };
}

const tracker = positionTracker();
const perAlgo = {};
let runs = 0, prompts = 0;

function runCase(procs, algo, label) {
    runs++;
    const steps = generateSteps(procs, algo);
    const ref = reference(procs, algo);
    const last = steps[steps.length - 1];
    check(last.phase === 'done', `${label}: last step not done`);
    check(JSON.stringify(last.completion) === JSON.stringify(ref.done), `${label}: completion mismatch`, { procs, algo, got: last.completion, want: ref.done });
    check(JSON.stringify(last.firstStart) === JSON.stringify(ref.first), `${label}: first-start mismatch`, { got: last.firstStart, want: ref.first });

    // Gantt chart covers [0, T] contiguously and matches the reference timeline.
    const flat = [];
    let prevEnd = 0;
    for (const b of last.gantt) {
        check(b.start === prevEnd && b.end > b.start, `${label}: gantt gap/overlap`, last.gantt);
        for (let x = b.start; x < b.end; x++) flat.push(b.pid);
        prevEnd = b.end;
    }
    check(JSON.stringify(flat) === JSON.stringify(ref.timeline), `${label}: gantt != reference timeline`, { flat, ref: ref.timeline });
    // Adjacent blocks never repeat a pid (continued runs are merged).
    for (let i = 1; i < last.gantt.length; i++) check(last.gantt[i].pid !== last.gantt[i - 1].pid, `${label}: unmerged gantt blocks`, last.gantt);

    // Averages in the final explanation agree with the reference.
    const n = procs.length;
    let w = 0, tat = 0;
    procs.forEach((p, i) => { tat += ref.done[i] - p.arrival; w += ref.done[i] - p.arrival - p.burst; });
    check(last.explanation.includes(`waiting time ${(w / n).toFixed(2)}`), `${label}: avg waiting text`, last.explanation);
    check(last.explanation.includes(`turnaround ${(tat / n).toFixed(2)}`), `${label}: avg turnaround text`, last.explanation);

    steps.forEach((s, i) => cleanStrings(s.explanation, `${label} step ${i}`));
    // Time never goes backwards.
    for (let i = 1; i < steps.length; i++) check(steps[i].time >= steps[i - 1].time, `${label}: time went backwards`);

    // Prompts.
    for (let i = 0; i + 1 < steps.length; i++) {
        const s = steps[i], nx = steps[i + 1];
        const p = predictFor(s, nx);
        if (s.phase === 'decide' && s.ready.length >= 2) {
            check(p !== null, `${label}: decide step with ${s.ready.length} ready has no prompt`);
        }
        if (!p) continue;
        prompts++;
        tracker.add(p);
        perAlgo[algo] = (perAlgo[algo] || 0) + 1;
        checkPrompt(p, `${label} prompt@${i}`);
        // Ground truth from the step alone, computed independently.
        const key = (x) => {
            const pr = s.procs[x];
            if (algo === 'fcfs') return [pr.arrival, x];
            if (algo === 'sjf') return [pr.burst, pr.arrival, x];
            if (algo === 'srtf') return [s.remaining[x], x === s.running ? 0 : 1, pr.arrival, x];
            return [pr.priority, pr.arrival, x];
        };
        let best = s.ready[0];
        for (const x of s.ready) {
            const a = key(x), b = key(best);
            for (let z = 0; z < a.length; z++) { if (a[z] !== b[z]) { if (a[z] < b[z]) best = x; break; } }
        }
        const answer = p.options[p.correct];
        check(answer === `P${best + 1}`, `${label}: prompt answer != ground truth`, { answer, best, step: i });
        check(answer === `P${nx.chosen + 1}`, `${label}: prompt answer != next step`, { answer, chosen: nx.chosen });
        // ...and the next step's last Gantt block is that process.
        const lb = nx.gantt[nx.gantt.length - 1];
        check(lb.pid === best, `${label}: next gantt block is not the answer`, { lb, best });
        // Options are exactly the ready set.
        check(JSON.stringify([...p.options].sort()) === JSON.stringify(s.ready.map(x => `P${x + 1}`).sort()), `${label}: options != ready set`);
        // The decide step must not already name the winner as dispatched.
        check(s.chosen === null, `${label}: decide step leaks chosen`);
    }
}

// Presets under every policy.
PRESETS.forEach(pr => ALGOS.forEach(a => runCase(pr.procs, a, `${pr.name}/${a}`)));

// Known textbook answers (Silberschatz-style example, preset 0).
{
    const tb = PRESETS[0].procs;
    const avg = (a) => {
        const s = generateSteps(tb, a); const l = s[s.length - 1];
        return tb.reduce((acc, p, i) => acc + l.completion[i] - p.arrival - p.burst, 0) / tb.length;
    };
    check(avg('srtf') === 6.5, 'textbook SRTF avg waiting should be 6.5', avg('srtf'));
    check(avg('fcfs') === 8.75, 'textbook FCFS avg waiting should be 8.75', avg('fcfs'));
}

// Random workloads.
const r = rng(20261020);
for (let k = 0; k < 400; k++) {
    const n = r.int(2, 6);
    const procs = Array.from({ length: n }, () => ({ arrival: r.int(0, 12), burst: r.int(1, 9), priority: r.int(1, 5) }));
    for (const a of ALGOS) runCase(procs, a, `rand${k}/${a}`);
}

check(quizQuestions.length === 3, 'quiz must have 3 questions');
quizQuestions.forEach((q, i) => { check(q.options.length === 4 && q.correct >= 0 && q.correct < 4, `quiz ${i} malformed`); });

process.exitCode = summary('cpu-scheduling',
    `${runs} runs, ${prompts} prompts (${Object.entries(perAlgo).map(([a, c]) => `${a} ${c}`).join(', ')}), answer position ${tracker.report()}`) ? 1 : 0;
