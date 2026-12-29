/* Memory Allocation: generator vs an independent free-list allocator (explicit
   hole list with coalescing, four policies, compaction), and the
   "which hole does this policy take" prompt. */
const { loadPage, check, cleanStrings, checkPrompt, positionTracker, rng, summary } = require('./harness.cjs');

const { generateSteps, predictFor, PRESETS, quizQuestions } = loadPage('operating-systems/memory-allocation',
    ['generateSteps', 'predictFor', 'PRESETS', 'quizQuestions']);

const MEM = 100, OS = 12;
const POLICIES = ['first', 'best', 'worst', 'next'];

/* Free list kept directly (not derived from blocks): allocation splits a hole,
   free inserts and coalesces. */
function reference(ops, policy, compact) {
    let free = [{ a: OS, s: MEM - OS }];
    let used = {};                 // name -> {a, s}
    let rover = OS;
    const events = [];             // one per alloc: {name, at|null, compacted}
    const failed = [];
    const pick = (size) => {
        const fits = free.filter(h => h.s >= size);
        if (!fits.length) return null;
        if (policy === 'first') return fits[0];
        if (policy === 'best') return fits.reduce((b, h) => (h.s < b.s ? h : b));
        if (policy === 'worst') return fits.reduce((b, h) => (h.s > b.s ? h : b));
        const order = [...free.filter(h => h.a + h.s > rover), ...free.filter(h => h.a + h.s <= rover)];
        return order.find(h => h.s >= size);
    };
    const take = (h, name, size) => {
        used[name] = { a: h.a, s: size };
        rover = h.a + size;
        if (h.s === size) free = free.filter(x => x !== h);
        else { h.a += size; h.s -= size; }
    };
    for (const o of ops) {
        if (o.op === 'free') {
            const b = used[o.name];
            if (!b) continue;
            delete used[o.name];
            free.push({ a: b.a, s: b.s });
            free.sort((x, y) => x.a - y.a);
            const merged = [];
            for (const h of free) {
                const last = merged[merged.length - 1];
                if (last && last.a + last.s === h.a) last.s += h.s; else merged.push({ ...h });
            }
            free = merged;
            continue;
        }
        let h = pick(o.size);
        if (h) { events.push({ name: o.name, at: h.a, compacted: false }); take(h, o.name, o.size); continue; }
        const total = free.reduce((x, y) => x + y.s, 0);
        if (compact && total >= o.size) {
            let cur = OS;
            Object.values(used).sort((x, y) => x.a - y.a).forEach(b => { b.a = cur; cur += b.s; });
            free = [{ a: cur, s: MEM - cur }];
            rover = cur;
            h = pick(o.size);
            events.push({ name: o.name, at: h.a, compacted: true });
            take(h, o.name, o.size);
        } else {
            events.push({ name: o.name, at: null, compacted: false });
            failed.push(o.name);
        }
    }
    return { free, used, events, failed };
}

const tracker = positionTracker();
let runs = 0, prompts = 0, failPrompts = 0, compactions = 0;

function runCase(ops, policy, compact, label) {
    runs++;
    const steps = generateSteps(ops, policy, compact);
    const ref = reference(ops, policy, compact);
    const last = steps[steps.length - 1];
    check(last.phase === 'done', `${label}: no done step`);
    check(JSON.stringify(last.failed) === JSON.stringify(ref.failed), `${label}: failed list`, { got: last.failed, want: ref.failed, ops });
    check(JSON.stringify(last.holes.map(h => [h.start, h.size])) === JSON.stringify(ref.free.map(h => [h.a, h.s])), `${label}: final holes`, { got: last.holes, want: ref.free });
    const places = steps.filter(s => s.phase === 'place');
    const okEvents = ref.events.filter(e => e.at !== null);
    check(places.length === okEvents.length, `${label}: placement count`);
    places.forEach((s, k) => {
        const e = okEvents[k];
        check(e && s.request.name === e.name && s.chosen === e.at && Boolean(s.retry) === e.compacted, `${label}: placement ${k}`, { got: [s.request.name, s.chosen, s.retry], want: e });
    });
    compactions += last.compactions;

    for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        cleanStrings(s.explanation, `${label} step ${i}`);
        // Blocks never overlap and stay inside user memory.
        const bs = [...s.blocks].sort((a, b) => a.start - b.start);
        let cur = OS;
        bs.forEach(b => { check(b.start >= cur && b.start + b.size <= MEM, `${label}: overlap @${i}`, bs); cur = b.start + b.size; });
        check(s.free + bs.reduce((x, b) => x + b.size, 0) === MEM - OS, `${label}: memory not conserved @${i}`);
    }

    for (let i = 0; i + 1 < steps.length; i++) {
        const s = steps[i], nx = steps[i + 1];
        const p = predictFor(s, nx);
        if (s.phase === 'request') check((p !== null) === (s.holes.length > 0), `${label}: prompt iff there are holes`);
        if (!p) continue;
        prompts++;
        tracker.add(p);
        checkPrompt(p, `${label} prompt@${i}`);
        check(p.options.length === s.holes.length + 1, `${label}: options != holes + fail`);
        // Ground truth from the step's holes, recomputed here.
        const size = s.request.size;
        const fits = s.holes.filter(h => h.size >= size);
        let truth = null;
        if (fits.length) {
            if (policy === 'first') truth = fits[0];
            else if (policy === 'best') truth = fits.reduce((b, h) => (h.size < b.size ? h : b));
            else if (policy === 'worst') truth = fits.reduce((b, h) => (h.size > b.size ? h : b));
            else truth = [...s.holes.filter(h => h.start + h.size > s.ptr), ...s.holes.filter(h => h.start + h.size <= s.ptr)].find(h => h.size >= size);
        }
        const label2 = truth ? `Hole @ ${truth.start} (${truth.size} KB)` : 'No hole fits — the request fails';
        if (!truth) failPrompts++;
        check(p.options[p.correct] === label2, `${label}: prompt vs ground truth`, { label2, p, holes: s.holes, ptr: s.ptr });
        const nextSays = nx.phase === 'fail' ? 'No hole fits — the request fails' : `Hole @ ${nx.chosen} (${s.holes.find(h => h.start === nx.chosen).size} KB)`;
        check(p.options[p.correct] === nextSays, `${label}: prompt vs next step`);
    }
}

PRESETS.forEach(pr => POLICIES.forEach(p => [true, false].forEach(c => runCase(pr.ops, p, c, `${pr.name}/${p}/${c ? 'compact' : 'plain'}`))));

// The presets show what their notes claim.
{
    const failedOf = (ops, p) => { const s = generateSteps(ops, p, false); return s[s.length - 1].failed; };
    const [frag, best, worst, next] = PRESETS.map(p => p.ops);
    check(POLICIES.every(p => failedOf(frag, p).length === 1), 'Fragmentation: every policy fails once');
    check(POLICIES.every(p => generateSteps(frag, p, true).some(s => s.phase === 'compact')), 'Fragmentation: compaction happens');
    check(failedOf(best, 'best').length === 0 && failedOf(best, 'worst').length > 0, 'Best fit wins preset');
    check(failedOf(worst, 'worst').length === 0 && failedOf(worst, 'best').length > 0, 'Worst fit wins preset');
    check(failedOf(next, 'next').length > 0 && failedOf(next, 'first').length === 0, 'Next fit stumbles preset');
}

const r = rng(9001);
for (let k = 0; k < 400; k++) {
    const names = 'ABCDEFGHIJ'.split('');
    const ops = [];
    const live = [];
    let n = 0;
    const len = r.int(3, 12);
    for (let j = 0; j < len && n < 10; j++) {
        if (live.length >= 1 && r() < 0.35) { const x = r.int(0, live.length - 1); ops.push({ op: 'free', name: live[x] }); live.splice(x, 1); }
        else { const name = names[n++]; ops.push({ op: 'alloc', name, size: r.int(1, 40) }); live.push(name); }
    }
    POLICIES.forEach(p => runCase(ops, p, r() < 0.5, `rand${k}/${p}`));
}

check(quizQuestions.length === 3, 'quiz must have 3 questions');
process.exitCode = summary('memory-allocation', `${runs} runs, ${prompts} prompts (${failPrompts} where it fails), ${compactions} compactions, ${tracker.report()}`) ? 1 : 0;
