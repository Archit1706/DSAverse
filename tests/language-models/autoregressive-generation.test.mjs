// Autoregressive Generation page: node autoregressive-generation.test.mjs <repo root>
// Ground truth: the tour's story replayed independently (forward pass, float64
// softmax, own nucleus, one seeded draw per step with an inverse-CDF walk);
// positions processed recomputed from the replayed lengths; the swap act
// replayed with the forced token; the Explore loop extended one token at a time
// must equal a full run; both breaks checked; the misconception's 112-story
// measurement rerun (about 90 s).
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { slicePage, loadModel, harness, clean, rateReport } from './_slice.mjs';

const root = process.argv[2] ?? process.cwd();
const H = harness('autoregressive-generation');
const { ok } = H;
const { G, model } = await loadModel(root);
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);
const P = await slicePage(root, 'app/language-models/autoregressive-generation/page.js', {
    name: 'autoregressive-generation',
    imports: [['{ nextToken, rankTokens, filterTopP, sampleToken }', 'lib/ml/tinyGpt.js'], ['{ softmax }', 'lib/ml/tensor.js'], ['{ createRng }', 'lib/random.js']],
    icons: ['Compass', 'MousePointer2', 'RefreshCw', 'ListOrdered', 'BookOpen', 'OctagonX', 'Calculator', 'Shuffle', 'ListChecks', 'Wrench', 'StepForward', 'FastForward', 'RotateCcw'],
    exports: ['generateSteps', 'predictFor', 'formulaFor', 'runLoop', 'loopStep', 'makeLogits', 'positionsBefore', 'STORY', 'COST_PLAN', 'PROMPT', 'MAX_TOKENS'],
});
const tok = model.tokenizer, V = 640;
const enc = (s) => [10, ...tok.encode(s)];
const lastLogits = (ids) => { const w = ids.slice(-64); const { logits } = G.forward(model, w, { capture: false }); return Array.from(logits.data.subarray((logits.rows - 1) * V, logits.rows * V)); };
const sm = (z, T = 1) => { const s = z.map(v => v / T); const m = Math.max(...s); const e = s.map(v => Math.exp(v - m)); const t = e.reduce((a, b) => a + b, 0); return e.map(v => v / t); };
const order = (p) => p.map((_, i) => i).sort((a, b) => p[b] - p[a] || a - b);
function nucleus(p, top) {
    if (top >= 1) return p.slice();
    const keep = new Set(); let acc = 0;
    for (const i of order(p)) { keep.add(i); acc += p[i]; if (acc >= top) break; }
    const q = p.map((x, i) => (keep.has(i) ? x : 0)); const t = q.reduce((a, b) => a + b, 0);
    return q.map(x => x / t);
}
function draw(q, u) { for (let i = 0; i < q.length; i++) { u -= q[i]; if (u < 0) return i; } return order(q)[0]; }

/** Independent replay: one rng for the whole run, one draw per step. */
function replay(prompt, { seed, T = 1, topP = 1, greedy = false, banStop = false, window = 0 }, { force = null, max = 120 } = {}) {
    const rng = createRng(seed);
    const ids = [...prompt], out = [];
    for (let n = 0; n < max; n++) {
        const input = window ? ids.slice(-window) : ids.slice(-64);
        let p = sm(lastLogits(input), T);
        const stop = p[10];
        if (banStop) { const k = 1 - p[10]; p = p.map((x, i) => (i === 10 ? 0 : x / k)); }
        const q = nucleus(p, topP);
        const u = rng.next();
        let c = greedy ? order(p)[0] : draw(q, u);
        if (force && n === force.at) c = force.id;
        out.push({ len: input.length, c, p: p[c], stop, kept: q.filter(x => x > 0).length });
        ids.push(c);
        if (c === 10 && !banStop) break;
    }
    return { ids, out };
}

/* 1. The tour's story. */
const steps = P.generateSteps(model);
const prompt = enc(P.PROMPT);
const ref = replay(prompt, P.STORY);
const logitsOf = P.makeLogits(model);
const run = P.runLoop(logitsOf, prompt, P.STORY);
ok(run.steps.length === ref.out.length, `story length ${run.steps.length} vs ${ref.out.length}`);
ref.out.forEach((r, n) => {
    const s = run.steps[n];
    ok(s.chosen === r.c, () => `step ${n}: chose ${s.chosen} vs ${r.c}`);
    ok(s.len === r.len && s.len === Math.min(64, prompt.length + n), `step ${n} length`);
    ok(Math.abs(s.p - r.p) < 1e-5 && Math.abs(s.pStop - r.stop) < 1e-5, `step ${n} probabilities`);
    ok(s.kept === r.kept, `step ${n} nucleus size`);
    ok(s.top.some(t => t.id === s.chosen), `step ${n} shows the chosen token`);
    ok(s.top.slice(0, 6).every((t, i, a) => i === 0 || a[i - 1].p >= t.p), `step ${n} top sorted`);
});
ok(ref.ids[ref.ids.length - 1] === 10, 'story ends on the newline');
ok(ref.out.slice(0, -1).every(r => r.c !== 10), 'no earlier newline');
const story = tok.decode(ref.ids.slice(1, -1));
ok(story.startsWith('One day, Noah went to the forest.') && story.endsWith('Sam said thank you to Noah.'), `story text: ${story}`);
const gen = ref.out.length;
ok(gen === 57, `57 generated tokens (got ${gen})`);
const lastStop = ref.out[gen - 1].stop;
ok(Math.abs(lastStop - 0.294) < 0.0005, `final P(newline) ${lastStop}`);
ok(Math.max(...ref.out.slice(0, -1).map(r => r.stop)) < 0.001, 'newline below 0.001 before the end');

/* 2. Step texts and numbers. */
const tri = ref.out.reduce((a, r) => a + r.len, 0);
ok(tri === (4 + 60) * 57 / 2, `positions total ${tri}`);
const byKind = (k) => steps.filter(s => s.kind === k);
ok(steps.length === 34, `34 steps (got ${steps.length})`);
ok(byKind('story')[0].explanation.includes(`Only ${ref.out.filter(r => r.p < 0.5).length} of the 57`), 'story: tokens below 0.5');
ok(byKind('stop')[0].explanation.includes('at all 56 earlier steps') && byKind('stop')[0].explanation.includes('6 sentences had already ended'), () => `stop text: ${byKind('stop')[0].explanation}`);
ok(steps.find(s => s.phase === 'stop').explanation.includes('0.294'), 'last-turn text quotes 0.294');
ok(byKind('cost')[0].explanation.includes('1,824'), 'cost total 1,824');
for (const s of steps) {
    ok(clean(s.explanation), () => `explanation: ${s.explanation}`);
    ok(clean(P.formulaFor(s)), () => `formula: ${P.formulaFor(s)}`);
    ok(s.act >= 1 && s.act <= 7 && clean(s.actName), 'act');
}
const chosenWord = (n) => JSON.stringify(tok.decode([ref.out[n].c]));
steps.filter(s => s.kind === 'tick').forEach(s => {
    ok(s.explanation.includes(`read ${ref.out[s.n].len} tokens`) && s.explanation.includes(chosenWord(s.n)), `tick ${s.n}`);
    ok(s.input.length === prompt.length + s.n, 'tick input length');
});

/* 3. Re-reading prompts: correct total from the replayed lengths and the next step. */
const prompts = [];
steps.forEach((s, i) => {
    const pr = P.predictFor(s, steps[i + 1]);
    if (!pr) return;
    prompts.push({ ...pr, step: s });
    const before = ref.out.slice(0, s.n).reduce((a, r) => a + r.len, 0);
    const answer = before + ref.out[s.n].len;
    ok(s.before === before, `prompt ${s.k} before ${s.before} vs ${before}`);
    ok(pr.options[pr.correct] === answer.toLocaleString('en-US'), `prompt ${s.k} answer`);
    ok(steps[i + 1].total === answer && steps[i + 1].explanation.includes(answer.toLocaleString('en-US')), 'next step reveals the same total');
    ok(new Set(pr.options).size === 4, 'distinct options');
    ok([pr.question, pr.because, ...pr.options].every(clean), 'clean prompt strings');
    const v = pr.options.map(o => Number(o.replace(/,/g, '')));
    ok(v.every((x, j) => j === 0 || x === v[j - 1] + 1), 'four consecutive totals');
});
ok(prompts.length === 8, `8 prompts (got ${prompts.length})`);
const vals = (p) => p.options.map(o => Number(o.replace(/,/g, '')));
const rep = rateReport('re-reading prompts', prompts, {
    'before + 1 (only the new token)': (p) => vals(p).indexOf(p.step.before + 1),
    'before + L - 1': (p) => vals(p).indexOf(p.step.before + p.step.len - 1),
    'before + L + 1': (p) => vals(p).indexOf(p.step.before + p.step.len + 1),
    'L(L+1)/2': (p) => vals(p).indexOf(p.step.len * (p.step.len + 1) / 2),
});
ok(rep.best - rep.chance <= 0.1, 'best fixed button within 10 points');
steps.forEach((s, i) => { if (s.kind !== 'cost') ok(P.predictFor(s, steps[i + 1]) === null, 'no prompt outside act 5'); });

/* 4. The swap act, replayed with the forced token. */
const sw = byKind('swap')[0];
const forced = replay(prompt, P.STORY, { force: { at: sw.at, id: sw.alt } });
ok(forced.ids.join() === sw.swapped.ids.join(), 'swapped story replays');
ok(sw.original.ids.join() === ref.ids.join(), 'original story in the swap act');
ok(sw.alt !== sw.was && ref.out[sw.at].c === sw.was, 'swap replaces the drawn token');
const A = ref.ids.slice(prompt.length + sw.at + 1), B = forced.ids.slice(prompt.length + sw.at + 1);
let differ = 0; for (let i = 0; i < Math.max(A.length, B.length); i++) if (A[i] !== B[i]) differ++;
ok(sw.explanation.includes(`${differ} of the ${Math.max(A.length, B.length)} later positions`), () => `swap count ${differ}: ${sw.explanation}`);

/* 5. Explore: extending one token at a time equals a full run; the breaks. */
for (const [text, cfg] of [['One day,', { seed: 6, T: 1, topP: 0.9 }], ['After lunch, Ella', { seed: 3, T: 1.3, topP: 0.8 }], ['', { seed: 11, T: 0.7, topP: 1 }], ['Mia and Sam', { greedy: true, seed: 1 }]]) {
    const pr = enc(text);
    const full = P.runLoop(logitsOf, pr, cfg);
    const ids = [...pr]; const st = [];
    for (let n = 0; n < 120; n++) {
        const s = P.loopStep(logitsOf, ids, cfg, cfg.greedy ? 0 : st.length);
        st.push(s); ids.push(s.chosen);
        if (s.chosen === 10) break;
    }
    ok(ids.join() === full.ids.join(), `one-at-a-time equals a full run (${text || 'empty'})`);
    const indep = replay(pr, { seed: cfg.seed, T: cfg.T ?? 1, topP: cfg.topP ?? 1, greedy: !!cfg.greedy });
    ok(indep.ids.join() === full.ids.join(), `independent replay (${text || 'empty'})`);
}
const banned = P.runLoop(logitsOf, prompt, { ...P.STORY, banStop: true });
ok(banned.steps.length === P.MAX_TOKENS && banned.steps.every(s => s.chosen !== 10), 'ban: runs to the limit, never draws the newline');
ok(banned.steps.every((s, n) => s.len === Math.min(64, prompt.length + n)), 'ban: input capped at 64');
ok(banned.steps.some(s => s.pStop > 0.2), 'ban: the model wanted to stop somewhere');
const banRef = replay(prompt, { ...P.STORY, banStop: true }, { max: P.MAX_TOKENS });
ok(banRef.ids.join() === banned.ids.join(), 'ban: independent replay');
ok(banRef.out.every((r, n) => Math.abs(r.stop - banned.steps[n].pStop) < 1e-5), 'ban: P(newline) is the unbanned value');
const narrow = P.runLoop(logitsOf, prompt, { ...P.STORY, window: 2 });
ok(narrow.steps.every(s => s.len === 2), 'window 2: every turn reads 2 tokens');
ok(replay(prompt, { ...P.STORY, window: 2 }).ids.join() === narrow.ids.join(), 'window 2: independent replay');

/* 6. The misconception: 112 greedy stories, swap the 5th generated token. */
const OPEN = ['One day,', 'One morning,', 'Last week,', 'After lunch,', 'That evening,', 'On a sunny day,', 'Early one morning,'];
const NAMES = ['Mia', 'Sam', 'Leo', 'Ava', 'Noah', 'Zoe', 'Max', 'Lily', 'Ben', 'Ella', 'Omar', 'Nina', 'Theo', 'Ruby', 'Kai', 'Iris'];
const greedyRun = (ids, n = 90) => { ids = [...ids]; for (let k = 0; k < n; k++) { const c = order(sm(lastLogits(ids)))[0]; ids.push(c); if (c === 10) break; } return ids; };
let changed = 0, total = 0, frac = 0;
for (const o of OPEN) for (const nm of NAMES) {
    const pr = enc(`${o} ${nm}`);
    const orig = greedyRun(pr);
    const at = pr.length + 4;
    if (at >= orig.length - 1) continue;
    const second = order(sm(lastLogits(orig.slice(0, at))))[1];
    const alt = greedyRun([...orig.slice(0, at), second]);
    const ra = orig.slice(at + 1), rb = alt.slice(at + 1);
    const L = Math.max(ra.length, rb.length);
    let d = 0; for (let i = 0; i < L; i++) if (ra[i] !== rb[i]) d++;
    total++; if (d > 0) changed++; frac += d / L;
}
console.log(`misconception: ${changed}/${total} changed, mean fraction ${(frac / total).toFixed(3)}`);
ok(total === 112 && changed === 112, `112 of 112 changed (${changed}/${total})`);
ok(Math.round(100 * frac / total) === 55, `mean 55% (${(frac / total).toFixed(3)})`);

/* 7. Quiz arithmetic. */
ok(Array.from({ length: 60 }, (_, i) => i + 1).reduce((a, b) => a + b, 0) === 1830, '1 + … + 60 = 1,830');

H.done(`best fixed button ${(100 * rep.best).toFixed(1)}% vs chance ${(100 * rep.chance).toFixed(1)}%`);
