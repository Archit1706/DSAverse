import { loadPage, rng, randInt, pick, makeChecker, scanStrings, checkPrompt } from './load-page.mjs';

const P = loadPage('app/database-systems/lsm-trees/page.js', ['generateSteps', 'predictFor', 'PRESETS', 'randomPlan', 'MEMTABLE_CAP', 'L0_LIMIT']);
const c = makeChecker('lsm-trees');
const h1 = (k) => (k * 7 + 3) % 16, h2 = (k) => (k * 11 + 5) % 16;

const spread = {};
function check(plan, where) {
    const steps = P.generateSteps(plan, 'Test.');
    c.runs++;
    scanStrings(steps.map(s => s.explanation), (m) => c.ok(false, `${where}: ${m}`));
    // Independent model: a plain map.
    const model = new Map();
    let gets = 0;
    for (const op of plan) {
        if (op.kind === 'put') model.set(op.key, op.value);
        else if (op.kind === 'delete') model.delete(op.key);
        else {
            const res = steps.filter(s => s.phase === 'get-result')[gets++];
            c.ok(res !== undefined, `${where}: no result step for get(${op.key})`);
            if (res) c.eq(res.getResult, model.has(op.key) ? model.get(op.key) : null, `${where}: ${op.kind}(${op.key})`);
        }
    }
    for (const s of steps) {
        c.ok(s.mem.length < P.MEMTABLE_CAP || s.phase === 'put' || s.phase === 'delete', `${where}: memtable over capacity at ${s.phase}`);
        c.ok(s.l0.length < P.L0_LIMIT || s.phase === 'flush' || s.phase === 'compact-start', `${where}: L0 over limit at ${s.phase}`);
        for (const t of [...s.l0, ...(s.l1 ? [s.l1] : [])]) {
            const keys = t.entries.map(e => e.key);
            c.eq(keys, [...keys].sort((a, b) => a - b), `${where}: ${t.id} sorted`);
            c.eq(new Set(keys).size, keys.length, `${where}: ${t.id} unique keys`);
            // the Bloom filter never gives a false negative
            for (const k of keys) c.ok(t.bloom[h1(k)] === 1 && t.bloom[h2(k)] === 1, `${where}: ${t.id} Bloom false negative for ${k}`);
        }
        if (s.l1) c.ok(s.l1.entries.every(e => !e.tomb), `${where}: tombstone left in the bottom level`);
    }
    // Bloom decisions are right, and a "maybe" on a table without the key is reported as a false positive.
    for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        if (s.phase !== 'get-bloom') continue;
        const t = [...s.l0, ...(s.l1 ? [s.l1] : [])].find(x => x.id === s.focus);
        const k = s.op.key;
        c.eq(s.maybe, t.bloom[h1(k)] === 1 && t.bloom[h2(k)] === 1, `${where}: bloom verdict`);
        if (s.maybe) {
            const n = steps[i + 1];
            c.eq(n.phase, 'get-search', `${where}: maybe must be followed by a search`);
            c.eq(Boolean(n.found), t.entries.some(e => e.key === k), `${where}: search result`);
        }
    }
    for (let i = 0; i + 1 < steps.length; i++) {
        const s = steps[i], n = steps[i + 1];
        const p = P.predictFor(s, n);
        if (n.phase === 'get-bloom') c.ok(Boolean(p), `${where} step ${i}: missing bloom prompt`);
        if (!p) continue;
        checkPrompt(c, p, `${where} step ${i}`);
        spread[p.correct] = (spread[p.correct] ?? 0) + 1;
        if (n.phase === 'get-bloom') {
            // ground truth from the filter bits drawn at step s
            const t = [...s.l0, ...(s.l1 ? [s.l1] : [])].find(x => x.id === n.focus);
            const k = n.op.key;
            c.eq(p.correct, t.bloom[h1(k)] && t.bloom[h2(k)] ? 1 : 0, `${where} step ${i}: bloom truth`);
            c.eq(p.correct, n.maybe ? 1 : 0, `${where} step ${i}: bloom vs next`);
        } else {
            // ground truth: newest copy on screen, memtable then L0 newest first then L1
            const k = n.op.key;
            const order = [s.mem, ...s.l0.map(t => t.entries), ...(s.l1 ? [s.l1.entries] : [])];
            let truth = null;
            for (const entries of order) { const e = entries.find(x => x.key === k); if (e) { truth = e.tomb ? null : e.value; break; } }
            c.eq(p.options[p.correct], truth === null ? 'Nothing (not found)' : truth, `${where} step ${i}: get truth`);
            c.eq(p.options[p.correct], n.getResult === null ? 'Nothing (not found)' : n.getResult, `${where} step ${i}: get vs the read's result`);
        }
    }
}

for (const pr of P.PRESETS) check(pr.plan, pr.id);
const r = rng(65537);
for (let k = 0; k < 800; k++) check(P.randomPlan(r), `random#${k}`);
for (let k = 0; k < 400; k++) {
    const keys = [1, 2, 3, 5, 8, 13, 21];
    const plan = Array.from({ length: randInt(r, 5, 30) }, () => {
        const x = r(), key = pick(r, keys);
        return x < 0.5 ? { kind: 'put', key, value: pick(r, ['ant', 'bee', 'cat', 'dog']) } : x < 0.65 ? { kind: 'delete', key } : { kind: 'get', key };
    });
    check(plan, `dense#${k}`);
}
console.log('correct-option index spread:', JSON.stringify(spread));
process.exitCode = c.report() ? 1 : 0;
