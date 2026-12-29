/* Disk Scheduling: generator vs an independent cylinder-by-cylinder head
   simulator for all six algorithms, textbook totals, and the "where does the
   head go next" prompt. */
const { loadPage, check, cleanStrings, checkPrompt, positionTracker, rng, summary } = require('./harness.cjs');

const { generateSteps, predictFor, PRESETS, quizQuestions } = loadPage('operating-systems/disk-scheduling',
    ['generateSteps', 'predictFor', 'PRESETS', 'quizQuestions']);

const MAX = 199;
const ALGOS = ['fcfs', 'sstf', 'scan', 'cscan', 'look', 'clook'];

/* Reference: FCFS and SSTF greedily; the sweeping algorithms move the head one
   cylinder per tick, serving whatever it passes over. */
function reference(queue, head, dir, algo) {
    const order = [];
    let total = 0;
    let pos = head;
    let pending = new Set(queue);
    if (algo === 'fcfs') {
        queue.forEach(r => { total += Math.abs(r - pos); pos = r; order.push(r); });
        return { order, total };
    }
    if (algo === 'sstf') {
        while (pending.size) {
            let best = null;
            for (const p of pending) if (best === null || Math.abs(p - pos) < Math.abs(best - pos) || (Math.abs(p - pos) === Math.abs(best - pos) && p < best)) best = p;
            total += Math.abs(best - pos); pos = best; pending.delete(best); order.push(best);
        }
        return { order, total };
    }
    let step = dir === 'up' ? 1 : -1;
    const serveHere = () => { if (pending.has(pos)) { pending.delete(pos); order.push(pos); } };
    serveHere();
    let guard = 0;
    while (pending.size && guard++ < 100000) {
        const aheadExists = [...pending].some(p => (step > 0 ? p > pos : p < pos));
        if (!aheadExists) {
            if (algo === 'look') { step = -step; continue; }
            if (algo === 'clook') {
                const target = step > 0 ? Math.min(...pending) : Math.max(...pending);
                total += Math.abs(target - pos); pos = target; serveHere();
                continue;
            }
            const end = step > 0 ? MAX : 0;
            if (pos !== end) { pos += step; total++; serveHere(); continue; }
            if (algo === 'scan') { step = -step; continue; }
            // cscan: wrap to the opposite end
            const start = step > 0 ? 0 : MAX;
            total += Math.abs(start - pos); pos = start; serveHere();
            continue;
        }
        pos += step; total++; serveHere();
    }
    return { order, total };
}

const tracker = positionTracker();
let runs = 0, prompts = 0;
const stopKinds = {};

function runCase(queue, head, dir, algo, label) {
    runs++;
    const steps = generateSteps(queue, head, dir, algo);
    const ref = reference(queue, head, dir, algo);
    const last = steps[steps.length - 1];
    check(last.phase === 'done', `${label}: no done step`);
    check(JSON.stringify(last.served) === JSON.stringify(ref.order), `${label}: service order`, { got: last.served, want: ref.order, queue, head, dir });
    check(last.total === ref.total, `${label}: total seek`, { got: last.total, want: ref.total, queue, head, dir });
    check(last.pending.length === 0, `${label}: requests left pending`);
    // Path distances add up.
    let sum = 0;
    for (let i = 1; i < last.path.length; i++) sum += Math.abs(last.path[i] - last.path[i - 1]);
    check(sum === last.total, `${label}: path length != total`);
    // LOOK / C-LOOK never touch a disk end unless a request is there.
    if (algo === 'look' || algo === 'clook') last.path.slice(1).forEach(c => check(queue.includes(c), `${label}: ${algo} stopped at non-request ${c}`));
    steps.forEach((s, i) => cleanStrings(s.explanation, `${label} step ${i}`));

    for (let i = 0; i + 1 < steps.length; i++) {
        const s = steps[i], nx = steps[i + 1];
        const p = predictFor(s, nx);
        if (!p) continue;
        prompts++;
        tracker.add(p);
        stopKinds[nx.stop.kind] = (stopKinds[nx.stop.kind] || 0) + 1;
        checkPrompt(p, `${label} prompt@${i}`);
        // Ground truth: the reference path's next stop. The reference does not
        // record edge/jump stops, so recompute the generator-free answer here.
        const nextStop = (() => {
            const pos = s.head;
            const pend = s.pending;
            if (algo === 'fcfs') return s.queue.find(q => pend.includes(q));
            if (algo === 'sstf') return pend.reduce((b, x) => (Math.abs(x - pos) < Math.abs(b - pos) || (Math.abs(x - pos) === Math.abs(b - pos) && x < b) ? x : b));
            const up = s.travel === 'up';
            const ahead = pend.filter(x => (up ? x >= pos : x <= pos));
            // after a C-SCAN edge stop the next move is the wrap jump
            if (algo === 'cscan' && pos === (s.dir === 'up' ? MAX : 0) && !ahead.length) return s.dir === 'up' ? 0 : MAX;
            if (ahead.length) return up ? Math.min(...ahead) : Math.max(...ahead);
            if (algo === 'scan' || algo === 'cscan') {
                const end = up ? MAX : 0;
                if (pos !== end) return end;
                if (algo === 'scan') return up ? Math.max(...pend) : Math.min(...pend);
            }
            if (algo === 'look') return up ? Math.max(...pend) : Math.min(...pend);
            return s.dir === 'up' ? Math.min(...pend) : Math.max(...pend);   // clook jump
        })();
        check(p.options[p.correct] === `Cylinder ${nextStop}`, `${label}: prompt vs ground truth`, { truth: nextStop, p, head: s.head, pend: s.pending, travel: s.travel });
        check(p.options[p.correct] === `Cylinder ${nx.head}`, `${label}: prompt vs next step`);
    }
}

// Textbook totals (head 53, moving up; the circular jump counted).
{
    const tb = PRESETS[0];
    const want = { fcfs: 640, sstf: 236, scan: 331, cscan: 382, look: 299, clook: 322 };
    ALGOS.forEach(a => {
        const s = generateSteps(tb.queue, tb.head, tb.dir, a);
        check(s[s.length - 1].total === want[a], `textbook ${a} total = ${want[a]}`, s[s.length - 1].total);
    });
    // Moving down: SCAN = 53 + 183 = 236, the classic figure.
    const sd = generateSteps(tb.queue, tb.head, 'down', 'scan');
    check(sd[sd.length - 1].total === 236, 'textbook SCAN toward 0 = 236', sd[sd.length - 1].total);
}

PRESETS.forEach(pr => ALGOS.forEach(a => ['up', 'down'].forEach(d => runCase(pr.queue, pr.head, d, a, `${pr.name}/${a}/${d}`))));

const r = rng(2026);
for (let k = 0; k < 400; k++) {
    const n = r.int(1, 12);
    const set = new Set();
    while (set.size < n) set.add(r() < 0.08 ? r.pick([0, MAX]) : r.int(0, MAX));
    const queue = r.shuffle([...set]);
    const head = r() < 0.1 ? r.pick([0, MAX, queue[0]]) : r.int(0, MAX);
    ALGOS.forEach(a => runCase(queue, head, r() < 0.5 ? 'up' : 'down', a, `rand${k}/${a}`));
}

check(quizQuestions.length === 3, 'quiz must have 3 questions');
process.exitCode = summary('disk-scheduling', `${runs} runs, ${prompts} prompts ${JSON.stringify(stopKinds)}, ${tracker.report()}`) ? 1 : 0;
