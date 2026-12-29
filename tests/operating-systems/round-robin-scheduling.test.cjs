/* Round Robin: generator vs an independent tick-by-tick simulator, queue
   discipline, context-switch count, and the "finish or preempted" prompt. */
const { loadPage, check, cleanStrings, checkPrompt, positionTracker, rng, summary } = require('./harness.cjs');

const { generateSteps, predictFor, PRESETS, quizQuestions } = loadPage('operating-systems/round-robin-scheduling',
    ['generateSteps', 'predictFor', 'PRESETS', 'quizQuestions']);

/* Tick reference. At each instant: arrivals join first (by arrival, then
   index), then a process whose quantum just expired rejoins behind them, then
   a free CPU takes the head. */
function reference(procs, q) {
    const n = procs.length;
    const rem = procs.map(p => p.burst);
    const done = Array(n).fill(null), first = Array(n).fill(null);
    const queue = [];
    const timeline = [];
    let cur = null, used = 0, t = 0, last = null, switches = 0;
    const order = procs.map((p, i) => i).sort((a, b) => procs[a].arrival - procs[b].arrival || a - b);
    while (done.some(d => d === null)) {
        for (const i of order) if (procs[i].arrival === t) queue.push(i);
        if (cur !== null && used === q) { queue.push(cur); cur = null; }
        if (cur === null && queue.length) {
            cur = queue.shift(); used = 0;
            if (last !== null && last !== cur) switches++;
            last = cur;
            if (first[cur] === null) first[cur] = t;
        }
        timeline.push(cur);
        if (cur !== null) {
            rem[cur]--; used++;
            if (rem[cur] === 0) { done[cur] = t + 1; cur = null; }
        }
        t++;
        if (t > 10000) throw new Error('runaway');
    }
    return { done, first, switches, timeline };
}

const tracker = positionTracker();
let runs = 0, prompts = 0, finishes = 0;

function runCase(procs, q, label) {
    runs++;
    const steps = generateSteps(procs, q);
    const ref = reference(procs, q);
    const last = steps[steps.length - 1];
    check(last.phase === 'done', `${label}: no done step`);
    check(JSON.stringify(last.completion) === JSON.stringify(ref.done), `${label}: completion mismatch`, { procs, q, got: last.completion, want: ref.done });
    check(JSON.stringify(last.firstRun) === JSON.stringify(ref.first), `${label}: first-run mismatch`, { got: last.firstRun, want: ref.first });
    check(last.switches === ref.switches, `${label}: switch count`, { got: last.switches, want: ref.switches });

    const flat = [];
    let prevEnd = 0;
    for (const b of last.gantt) {
        check(b.start === prevEnd && b.end > b.start, `${label}: gantt gap`, last.gantt);
        if (b.pid !== null) check(b.end - b.start <= q, `${label}: slice longer than quantum`, b);
        for (let x = b.start; x < b.end; x++) flat.push(b.pid);
        prevEnd = b.end;
    }
    check(JSON.stringify(flat) === JSON.stringify(ref.timeline), `${label}: gantt != reference`, { flat, ref: ref.timeline });

    const n = procs.length;
    let resp = 0;
    procs.forEach((p, i) => { resp += ref.first[i] - p.arrival; });
    check(last.explanation.includes(`Average response ${(resp / n).toFixed(2)}`), `${label}: avg response text`, last.explanation);

    for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        cleanStrings(s.explanation, `${label} step ${i}`);
        // Every process is in exactly one place.
        const places = [...s.queue, ...s.finished, ...(s.cpu !== null ? [s.cpu] : [])];
        check(new Set(places).size === places.length, `${label}: process in two places @${i}`, { q: s.queue, f: s.finished, cpu: s.cpu });
        if (s.phase === 'dispatch') check(steps[i - 1].queue[0] === s.cpu, `${label}: dispatch is not the queue head @${i}`);
    }

    for (let i = 0; i + 1 < steps.length; i++) {
        const s = steps[i], nx = steps[i + 1];
        const p = predictFor(s, nx);
        if (s.phase === 'dispatch') check(p !== null, `${label}: dispatch without prompt`);
        if (!p) continue;
        prompts++;
        tracker.add(p);
        checkPrompt(p, `${label} prompt@${i}`);
        const truth = s.remaining[s.cpu] <= s.quantum;     // independent of the next step
        if (truth) finishes++;
        check(p.correct === (truth ? 0 : 1), `${label}: prompt vs ground truth`, { rem: s.remaining[s.cpu], q: s.quantum, p });
        const nextSays = nx.completion[s.cpu] !== null;
        check(p.correct === (nextSays ? 0 : 1), `${label}: prompt vs next step`);
        check(nx.ran === s.cpu, `${label}: next step ran someone else`);
    }
}

PRESETS.forEach(pr => { for (let q = 1; q <= 8; q++) runCase(pr.procs, q, `${pr.name}/q${q}`); });

const r = rng(77);
for (let k = 0; k < 400; k++) {
    const n = r.int(2, 6);
    const procs = Array.from({ length: n }, () => ({ arrival: r.int(0, 12), burst: r.int(1, 9) }));
    runCase(procs, r.int(1, 8), `rand${k}`);
}

// Monotone sanity on the "Long job + interactive" preset: q=1 must switch more than q=8.
{
    const pr = PRESETS[2].procs;
    const sw = (q) => { const s = generateSteps(pr, q); return s[s.length - 1].switches; };
    check(sw(1) > sw(8), 'small quantum should switch more', { q1: sw(1), q8: sw(8) });
}

check(quizQuestions.length === 3, 'quiz must have 3 questions');
process.exitCode = summary('round-robin-scheduling', `${runs} runs, ${prompts} prompts (${finishes} finish / ${prompts - finishes} preempt), ${tracker.report()}`) ? 1 : 0;
