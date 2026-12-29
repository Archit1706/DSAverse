/* Page Replacement: generator vs independent FIFO / LRU / OPT simulators,
   known fault counts, the stack property, and the hit/fault/evict prompt. */
const { loadPage, check, cleanStrings, checkPrompt, positionTracker, rng, summary } = require('./harness.cjs');

const { generateSteps, predictFor, PRESETS, quizQuestions } = loadPage('operating-systems/page-replacement',
    ['generateSteps', 'predictFor', 'PRESETS', 'quizQuestions']);

/* Independent simulator. Frames are slots; a fault fills the lowest empty slot,
   otherwise the victim's slot. FIFO keeps a queue, LRU a recency list, OPT
   scans ahead (ties — only possible between never-used pages — go to the
   lowest slot, the rule the page states). */
function reference(refs, F, algo) {
    const slots = Array(F).fill(null);
    const queue = [];          // FIFO order of pages
    const recency = [];        // LRU: least recent first
    const trace = [];
    let faults = 0;
    refs.forEach((page, k) => {
        const s = slots.indexOf(page);
        if (s >= 0) {
            if (algo === 'lru') { recency.splice(recency.indexOf(page), 1); recency.push(page); }
            trace.push({ hit: true, evicted: null, slots: [...slots] });
            return;
        }
        faults++;
        let evicted = null;
        let slot = slots.indexOf(null);
        if (slot < 0) {
            let victim;
            if (algo === 'fifo') victim = queue[0];
            else if (algo === 'lru') victim = recency[0];
            else {
                let best = -1, bestSlot = -1;
                slots.forEach((p, i) => {
                    let d = refs.indexOf(p, k + 1);
                    if (d < 0) d = Infinity;
                    if (d > best) { best = d; bestSlot = i; }
                });
                victim = slots[bestSlot];
            }
            slot = slots.indexOf(victim);
            evicted = victim;
            queue.splice(queue.indexOf(victim), 1);
            recency.splice(recency.indexOf(victim), 1);
        }
        slots[slot] = page;
        queue.push(page);
        recency.push(page);
        trace.push({ hit: false, evicted, slots: [...slots] });
    });
    return { faults, trace };
}

const tracker = positionTracker();
let runs = 0, prompts = 0;
const kinds = { hit: 0, free: 0, evict: 0 };

function runCase(refs, F, algo, label) {
    runs++;
    const steps = generateSteps(refs, F, algo);
    const ref = reference(refs, F, algo);
    const last = steps[steps.length - 1];
    check(last.phase === 'done', `${label}: no done step`);
    check(last.faults === ref.faults, `${label}: fault count`, { refs, F, algo, got: last.faults, want: ref.faults });
    check(last.faults + last.hits === refs.length, `${label}: faults + hits != length`);
    check(steps.length === refs.length + 2, `${label}: step count`);
    refs.forEach((_, k) => {
        const s = steps[k + 1];
        const r = ref.trace[k];
        check(s.last.hit === r.hit && s.last.evicted === r.evicted, `${label}: outcome @${k}`, { got: s.last, want: r });
        check(JSON.stringify(s.frames) === JSON.stringify(r.slots), `${label}: frames @${k}`, { got: s.frames, want: r.slots });
    });
    steps.forEach((s, i) => cleanStrings(s.explanation, `${label} step ${i}`));

    for (let i = 0; i + 1 < steps.length; i++) {
        const s = steps[i], nx = steps[i + 1];
        const p = predictFor(s, nx);
        if (s.next < refs.length) check(p !== null, `${label}: missing prompt @${i}`);
        if (!p) continue;
        prompts++;
        tracker.add(p);
        checkPrompt(p, `${label} prompt@${i}`);
        // Ground truth from the independent simulator at this reference.
        const r = ref.trace[s.next];
        const truth = r.hit ? 'Hit' : r.evicted === null ? 'Fault — load into a free frame' : `Fault — evict ${r.evicted}`;
        kinds[r.hit ? 'hit' : r.evicted === null ? 'free' : 'evict']++;
        check(p.options[p.correct] === truth, `${label}: prompt vs reference`, { truth, p });
        const nxt = nx.last.hit ? 'Hit' : nx.last.evicted === null ? 'Fault — load into a free frame' : `Fault — evict ${nx.last.evicted}`;
        check(p.options[p.correct] === nxt, `${label}: prompt vs next step`);
        // Every resident page is offered as a victim once memory is full.
        if (!s.frames.includes(null)) check(p.options.length === F + 1, `${label}: evict options incomplete`, p.options);
    }
}

const ALGOS = ['fifo', 'lru', 'opt'];

// Known answers.
{
    const tb = PRESETS[0].refs;
    const f = (a, F) => { const s = generateSteps(tb, F, a); return s[s.length - 1].faults; };
    check(f('fifo', 3) === 15, 'textbook FIFO/3 = 15', f('fifo', 3));
    check(f('lru', 3) === 12, 'textbook LRU/3 = 12', f('lru', 3));
    check(f('opt', 3) === 9, 'textbook OPT/3 = 9', f('opt', 3));
    const b = PRESETS[1].refs;
    const g = (F) => { const s = generateSteps(b, F, 'fifo'); return s[s.length - 1].faults; };
    check(g(3) === 9 && g(4) === 10, "Belady preset: FIFO 9 faults at 3 frames, 10 at 4", { f3: g(3), f4: g(4) });
}

PRESETS.forEach(pr => ALGOS.forEach(a => { for (let F = 1; F <= 6; F++) runCase(pr.refs, F, a, `${pr.name}/${a}/${F}`); }));

const r = rng(4242);
let anomalies = 0;
for (let k = 0; k < 400; k++) {
    const len = r.int(1, 24);
    const pages = r.int(2, 9);
    const refs = Array.from({ length: len }, () => r.int(0, pages));
    const F = r.int(1, 6);
    ALGOS.forEach(a => runCase(refs, F, a, `rand${k}/${a}/${F}`));
    // Stack property: LRU and OPT never fault more with more frames; OPT <= LRU, OPT <= FIFO.
    const cnt = (a, f) => { const s = generateSteps(refs, f, a); return s[s.length - 1].faults; };
    for (let f = 1; f < 7; f++) {
        check(cnt('lru', f + 1) <= cnt('lru', f), 'LRU stack property', { refs, f });
        check(cnt('opt', f + 1) <= cnt('opt', f), 'OPT stack property', { refs, f });
        if (cnt('fifo', f + 1) > cnt('fifo', f)) anomalies++;
    }
    check(cnt('opt', F) <= cnt('lru', F) && cnt('opt', F) <= cnt('fifo', F), 'OPT is a lower bound', { refs, F });
}

check(quizQuestions.length === 3, 'quiz must have 3 questions');
process.exitCode = summary('page-replacement',
    `${runs} runs, ${prompts} prompts (hit ${kinds.hit}, free frame ${kinds.free}, evict ${kinds.evict}), ${tracker.report()}; FIFO anomalies seen in random strings: ${anomalies}`) ? 1 : 0;
