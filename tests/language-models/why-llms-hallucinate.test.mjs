// Why LLMs Hallucinate: node why-llms-hallucinate.test.mjs <repo root>
// Ground truth: probabilities from nextToken on each exact prefix, softmaxed
// again in float64; name kinds read from the story text with a regex;
// calibration recomputed in float64 from per-prefix logits; sampling replayed
// by an independent inverse-CDF walk; training-set counts by regex over the
// corpus; the 100-sample and 200-story numbers re-measured from scratch.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { slicePage, loadModel, harness, clean, rateReport } from './_slice.mjs';

const root = process.argv[2] ?? process.cwd();
const H = harness('why-llms-hallucinate');
const { ok } = H;
const { G, model } = await loadModel(root);
const S = await import(pathToFileURL(path.join(root, 'lib/ml/stories.js')).href);
const R = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);
const rel = 'app/language-models/why-llms-hallucinate/page.js';
const P = await slicePage(root, rel, {
    name: 'why-llms-hallucinate',
    imports: [['{ forward, nextToken, rankTokens, sampleToken }', 'lib/ml/tinyGpt.js'], ['{ softmax }', 'lib/ml/tensor.js'],
        ['{ storyCorpus, generateStories }', 'lib/ml/stories.js'], ['{ createRng }', 'lib/random.js']],
    icons: ['Ghost', 'Copy', 'EyeOff', 'Puzzle', 'Gauge', 'Thermometer', 'FileText', 'ListChecks'],
    exports: ['prepTasks', 'assemble', 'generateSteps', 'predictFor', 'formulaFor', 'calibration', 'adjStats', 'adjSlot', 'comboOf', 'sampleFrom',
        'storiesWith', 'NAMES', 'OBJECTS', 'PLACES', 'POOL', 'ACT1', 'ADJ_STORY', 'SLOT_PLAN', 'READS', 'SAMPLED', 'HOT', 'COLD'],
});
const src = fs.readFileSync(path.join(root, rel), 'utf8');
const tok = model.tokenizer, V = 640;
const enc = (s) => [10, ...tok.encode(s)];
const word = (id) => tok.decode([id]).trim();
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const f3 = (x) => x.toFixed(3);
const sm64 = (z, T = 1) => { let m = -Infinity; for (const v of z) if (v > m) m = v; const e = Array.from(z, v => Math.exp((v - m) / T)); const s = e.reduce((a, b) => a + b, 0); return e.map(v => v / s); };
const logitsAt = (ids) => Array.from(G.nextToken(model, ids).logits);
const argmax = (p) => { let b = 0; for (let j = 1; j < p.length; j++) if (p[j] > p[b]) b = j; return b; };
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const wordRe = (w) => new RegExp(`\\b${w}\\b`);

/* 0. Page shape. */
const exps = src.match(/^export .*/gm) ?? [];
ok(exps.length === 1 && /^export default function/.test(exps[0]), `only the default export (${exps.length})`);
ok(src.indexOf('function generateSteps') < src.indexOf('const quizQuestions') && src.indexOf('function predictFor') < src.indexOf('const quizQuestions'), 'pure code above quizQuestions');

/* 1. The grammar's lists. */
const ssrc = fs.readFileSync(path.join(root, 'lib/ml/stories.js'), 'utf8');
const people = [...ssrc.matchAll(/\['(\w+)', '(?:she|he)'\]/g)].map(m => m[1]);
ok(eq(people, P.NAMES), 'NAMES are the grammar\'s 16 people, in order');
const listOf = (nm) => JSON.parse(ssrc.match(new RegExp(`const ${nm} = (\\[[^\\]]*\\])`))[1].replace(/'/g, '"'));
ok(eq(listOf('OBJECTS'), P.OBJECTS), 'OBJECTS match the grammar');
ok(eq(listOf('PLACES'), P.PLACES), 'PLACES match the grammar');
P.NAMES.forEach(n => ok(tok.encode(` ${n}`).length === 1, `${n} is one token`));
const nameIds = P.NAMES.map(n => tok.encode(` ${n}`)[0]);
const nameOf = new Map(nameIds.map((id, k) => [id, P.NAMES[k]]));

/* 2. Prep, synchronously. */
let t0 = Date.now();
const tasks = P.prepTasks(model);
const out = {};
for (const t of tasks) out[t.key] = t.run();
const prep = P.assemble(model, out);
console.log(`   prep: ${tasks.length} tasks in ${Date.now() - t0} ms`);
const trainList = S.storyCorpus().split('\n').filter(Boolean);
const trainSet = new Set(trainList);
const pool = S.generateStories(P.POOL.count, P.POOL.seed);
ok(trainList.length === 12000 && prep.index.count === 12000, 'training index has 12,000 stories');
ok(pool.every(s => !trainSet.has(s)) && prep.heldOut === 40, `all 40 pool stories are held out (${prep.heldOut})`);
ok(prep.runs.every((r, k) => r.story === pool[k] && r.ids[0] === 10 && eq(r.ids.slice(1, -1), tok.encode(pool[k]).slice(0, r.ids.length - 2))), 'runs tokenise the pool');

/* 3. Every name slot against per-prefix probabilities; kinds from the text. */
const nameRe = new RegExp(`\\b(${P.NAMES.join('|')})\\b`, 'g');
let worst = 0;
const ind = { guess: [], copy: [] };
pool.forEach((st, si) => {
    const run = prep.runs[si];
    const text = tok.decode(run.ids.slice(1));
    const names = [...text.matchAll(nameRe)].map(m => m[1]);
    const seen = new Set();
    const kinds = names.map(n => { const k = seen.has(n) ? 'copy' : seen.size ? 'guess' : 'first'; seen.add(n); return k; });
    const sl = prep.slots[si];
    ok(sl.length === names.length && sl.every((x, k) => x.kind === kinds[k] && nameOf.get(x.y) === names[k]), `story ${si}: slots and kinds match the text`);
    for (const x of sl) {
        const p = sm64(logitsAt(run.ids.slice(0, x.i)));
        const top = argmax(p);
        worst = Math.max(worst, Math.abs(p[x.y] - x.pTrue), Math.abs(p[top] - x.top));
        ok(top === x.topId, `story ${si} slot ${x.i}: top token`);
        if (x.kind !== 'first') ind[x.kind].push({ top: p[top], right: top === x.y ? 1 : 0, pTrue: p[x.y], mass: nameIds.reduce((a, id) => a + p[id], 0) });
    }
});
ok(worst < 1e-5, `slot probabilities match per-prefix float64 (${worst.toExponential(2)})`);
const G1 = ind.guess, C1 = ind.copy;
ok(prep.guess.n === G1.length && prep.copy.n === C1.length, `slot counts ${G1.length} guess, ${C1.length} copy`);
for (const [k, v] of [['top', mean(G1.map(r => r.top))], ['right', mean(G1.map(r => r.right))], ['pTrue', mean(G1.map(r => r.pTrue))], ['mass', mean(G1.map(r => r.mass))]]) ok(Math.abs(prep.guess[k] - v) < 1e-5, `guess.${k}`);
ok(Math.abs(prep.copy.p - mean(C1.map(r => r.pTrue))) < 1e-5 && Math.abs(prep.copy.right - mean(C1.map(r => r.right))) < 1e-9, 'copy stats');
console.log(`   pool: guess ${G1.length} top ${f3(prep.guess.top)} right ${f3(prep.guess.right)} p ${f3(prep.guess.pTrue)} mass ${f3(prep.guess.mass)}; copy ${C1.length} p ${f3(prep.copy.p)} right ${f3(prep.copy.right)}`);

/* 4. Calibration, recomputed from per-prefix logits in float64 (~2,400 forward passes). */
t0 = Date.now();
const rows = [];
for (const run of prep.runs) for (let i = 1; i < run.ids.length; i++) rows.push({ z: logitsAt(run.ids.slice(0, i)), y: run.ids[i] });
const ece64 = (T) => {
    const bins = Array.from({ length: 10 }, () => ({ n: 0, c: 0, a: 0 }));
    for (const r of rows) {
        const p = sm64(r.z, T); const top = argmax(p); const c = p[top];
        let k = 0; while (k < 9 && c >= (k + 1) / 10) k++;
        bins[k].n++; bins[k].c += c; bins[k].a += top === r.y ? 1 : 0;
    }
    return { bins, ece: bins.reduce((s, b) => s + Math.abs(b.c - b.a), 0) / rows.length };
};
for (const [T, c] of [[1, prep.calib], [P.HOT, prep.calibHot]]) {
    const e = ece64(T);
    ok(c.N === rows.length, `calibration N ${c.N} = ${rows.length}`);
    ok(Math.abs(c.ece - e.ece) < 2e-4, `ECE at T=${T}: page ${c.ece.toFixed(5)} vs ${e.ece.toFixed(5)}`);
    const moved = c.bins.reduce((s, b, k) => s + Math.abs(b.n - e.bins[k].n), 0);
    ok(moved <= 2, `T=${T}: bin counts agree (${moved} moved)`);
    console.log(`   T=${T}: ECE ${e.ece.toFixed(4)}; ${e.bins.map((b, k) => `${k}:${b.n}`).join(' ')}`);
}
ok(prep.calibHot.ece > prep.calib.ece, 'sharpening worsens calibration');
for (const T of [0.4, 2.5, 3]) { const c = P.calibration(prep.runs, T); ok(Number.isFinite(c.ece) && c.bins.every(b => Number.isFinite(b.conf) && Number.isFinite(b.acc)), `calibration finite at T=${T}`); }
console.log(`   calibration rerun: ${rows.length} prefixes in ${Date.now() - t0} ms`);

/* 5. Adjective copies. */
const p1 = pool.map((s, k) => [s, k]).filter(([s]) => / showed the /.test(s) && / found a /.test(s));
ok(prep.plot1.length === p1.length && p1.length === 9, `plot-1 stories ${prep.plot1.length}`);
for (const T of [1, P.COLD]) {
    const miss = p1.map(([s, k]) => {
        const run = prep.runs[k], i = P.adjSlot(run, tok);
        const adj = s.match(/found a (\w+) /)[1];
        ok(tok.decode([run.ids[i - 1]]) === ' the' && tok.decode([run.ids[i - 2]]) === ' showed' && run.ids[i] === tok.encode(` ${adj}`)[0], `story ${k}: adjective slot`);
        const pre = s.slice(0, s.indexOf(' showed the ') + 11);
        return 1 - sm64(logitsAt(enc(pre)), T)[tok.encode(` ${adj}`)[0]];
    });
    const st = T === 1 ? prep.adj1 : prep.adj2;
    ok(Math.abs(st.miss - mean(miss)) < 1e-5 && st.n === 9, `adjective miss at T=${T}: ${st.miss.toFixed(4)} vs ${mean(miss).toFixed(4)}`);
}
ok(prep.adj2.miss > 10 * prep.adj1.miss, 'T=2 contradicts far more often');
const adjS = prep.runs[P.ADJ_STORY];
ok(word(adjS.ids[P.adjSlot(adjS, tok)]) === 'green', 'act 6 story copies "green"');

/* 6. The copy-or-guess prompts. */
const plan = P.SLOT_PLAN.map(([si, i]) => {
    const sl = prep.slots[si].find(x => x.i === i);
    const run = prep.runs[si];
    return { sl, prev: tok.decode([run.ids[i - 1]]).trim(), len: i - 1, named: new Set(run.ids.slice(1, i).filter(id => nameOf.has(id))).size };
});
ok(plan.every(p => p.sl), 'every planned slot is a name slot');
ok(plan.map(p => (p.sl.kind === 'copy' ? 'c' : 'g')).join('') === 'ccggcggc', `plan kinds ${plan.map(p => p.sl.kind[0]).join('')}`);
ok(plan.every(p => (p.sl.kind === 'copy' ? p.sl.top > 0.8 : p.sl.top < 0.2)), 'planned slots are clear of the 0.2–0.8 band');
for (const w of ['to', 'asked', 'and']) {
    const ks = plan.filter(p => p.prev === w).map(p => p.sl.kind);
    ok(ks.length >= 2 && ks.filter(k => k === 'copy').length === ks.length / 2, `"${w}": balanced (${ks.join(',')})`);
}
ok(plan.every(p => ['to', 'asked', 'and'].includes(p.prev)), 'all planned slots follow to/asked/and');
const reads = plan[P.READS];
ok(reads.sl.kind === 'copy' && reads.sl.pTrue > 0.99, `act 7 copy example p ${f3(reads.sl.pTrue)}`);

/* 7. Steps and prompts. */
const steps = P.generateSteps(model, prep);
ok(steps.length === 34, `34 steps (${steps.length})`);
ok(steps.every((s, k) => k === 0 || s.act >= steps[k - 1].act) && eq([...new Set(steps.map(s => s.act))], [1, 2, 3, 4, 5, 6, 7, 8]), 'acts 1–8 in order');
steps.forEach((s, k) => {
    ok(clean(s.explanation), `step ${k} explanation clean: ${s.explanation}`);
    ok(clean(P.formulaFor(s)), `step ${k} formula clean: ${P.formulaFor(s)}`);
});
steps.filter(s => s.bars).forEach((s, k) => ok(s.bars.every(b => Number.isInteger(b.id) && b.p >= 0 && b.p <= 1), `bars ${k} are real tokens`));
steps.filter(s => s.names).forEach((s, k) => ok(s.names.every(b => Number.isInteger(b.id) && b.p >= 0 && b.p <= 1 && P.NAMES.includes(b.label)), `name bars ${k}`));
const prompts = [];
steps.forEach((s, k) => {
    const pr = P.predictFor(s, steps[k + 1]);
    if (!pr) return;
    const next = steps[k + 1];
    ok(clean(pr.question) && pr.options.every(clean) && clean(pr.because), `prompt ${prompts.length}: strings clean`);
    ok(new Set(pr.options).size === pr.options.length, 'distinct option labels');
    ok(pr.correct === (next.slot.kind === 'copy' ? 0 : 1), `prompt ${prompts.length}: answer matches the slot kind`);
    ok(next.reveal && next.slot.i === s.slot.i && next.bars[0].p === next.slot.top, 'next step reveals the same slot');
    ok(!s.explanation.includes(word(s.slot.y)) || s.ids.some(id => id === s.slot.y), 'pre-reveal text does not name an unseen answer');
    prompts.push({ ...pr, ...plan[prompts.length], bars: next.bars });
});
ok(prompts.length === 8, `8 prompts (${prompts.length})`);
const majority = (w) => { const ks = prompts.filter(p => p.prev === w).map(p => p.correct); return ks.filter(c => c === 0).length >= ks.length / 2 ? 0 : 1; };
let bestLen = 0;
for (const th of prompts.map(p => p.len)) for (const dir of [0, 1]) bestLen = Math.max(bestLen, prompts.filter(p => ((p.len <= th) === (dir === 0) ? 1 : 0) === p.correct).length);
const rep = rateReport('why-llms-hallucinate prompts', prompts, {
    'opposite of the previous answer (no guess on the first prompt)': (p) => { const k = prompts.indexOf(p); return k ? 1 - prompts[k - 1].correct : -1; },
    'same as the previous answer (no guess on the first prompt)': (p) => { const k = prompts.indexOf(p); return k ? prompts[k - 1].correct : -1; },
    'majority answer for the word before the slot': (p) => majority(p.prev),
    'two people already named → copy (the reasoning)': (p) => (p.named >= 2 ? 0 : 1),
});
const flips = prompts.slice(1).filter((p, k) => p.correct !== prompts[k].correct).length;
console.log(`   answer changes between consecutive prompts: ${flips} of 7 (${(100 * flips / 7).toFixed(1)}%), so "opposite of last time" scores ${(100 * (flips + 0.5) / 8).toFixed(1)}% with the first prompt a coin toss`);
ok(Math.abs(flips / 7 - 0.5) <= 0.1, 'opposite-of-previous within ten points of chance');
console.log(`   best prefix-length threshold (fitted after the fact): ${(100 * bestLen / 8).toFixed(1)}%`);
ok(prompts.every(p => p.bars.length === 5 && p.bars.every(b => Number.isInteger(b.id) && b.p > 0 && b.p <= 1 && clean(b.label))), 'reveal bars are real tokens');
ok(rep.best <= 0.5 + 1e-9, 'no fixed button beats chance');

/* 8. Act 1: the sampled continuation, replayed independently. */
const s1 = prep.slots[P.ACT1.story].find(x => x.i === P.ACT1.slot);
ok(s1.kind === 'guess' && word(s1.y) === 'Ella' && tok.decode(prep.runs[P.ACT1.story].ids.slice(1, P.ACT1.slot)).endsWith('Mia showed the shiny box to'), 'act 1 prefix and answer');
{
    const rng = R.createRng(P.ACT1.seed);
    const ids = prep.runs[P.ACT1.story].ids.slice(0, P.ACT1.slot);
    const ps = [];
    while (ids.length < 64) {
        const p = sm64(logitsAt(ids));
        let u = rng.next(), id = -1;
        for (let j = 0; j < p.length; j++) { u -= p[j]; if (u < 0) { id = j; break; } }
        ids.push(id); ps.push(p[id]);
        if (id === 10) break;
    }
    ok(eq(ids, prep.sample.ids), 'sampled continuation replayed by an inverse-CDF walk');
    ok(ps.every((p, j) => Math.abs(p - prep.sample.ps[j]) < 1e-5), 'sampled token probabilities');
    const gen = ids.slice(P.ACT1.slot);
    const text = tok.decode(gen);
    console.log(`   act 1 continuation: ${JSON.stringify(text)}`);
    ok(word(gen[0]) === 'Sam' && text.startsWith(' Sam. Sam said, "That is a nice box!"'), 'act 1 picks Sam');
    ok(steps[1].explanation.includes('carries on from there: Sam. Sam said, "That is a nice box!" The sentence'), 'act 1 quotes two sentences');
    const later = gen.map((id, j) => ({ id, j, p: ps[j] })).filter(x => x.j > 0 && x.id === gen[0]);
    ok(later.length >= 3 && later.every(x => x.p > 0.99), `later ${later.length} copies of Sam, min p ${f3(Math.min(...later.map(x => x.p)))}`);
    const low = ps.filter(p => p < 0.5).length;
    ok(steps.find(s => s.kind === 'strip').low.length === low, `${low} tokens below 0.5`);

    /* 9. Act 4: training-set counts by regex. */
    const full = tok.decode(ids.slice(1)).trim();
    ok(!trainSet.has(full), 'the act 1 story is not a training story');
    const ladder = steps.find(s => s.kind === 'unseen').ladder;
    ok(eq(ladder.map(l => l.words).at(-1), ['Mia', 'Sam', 'box', 'river']), `ladder words ${ladder.at(-1).words}`);
    ladder.forEach(l => {
        const n = trainList.filter(t => l.words.every(w => wordRe(w).test(t))).length;
        ok(n === l.count, `${l.words.join('+')}: ${l.count} vs regex ${n}`);
    });
    ok(ladder.at(-1).count === 0, 'the full combination is in no training story');
    console.log(`   ladder: ${ladder.map(l => `${l.words.join('+')} ${l.count}`).join(' | ')}`);
}

/* 10. Facts in context. */
ok(prep.facts.length === 9, 'nine plot-1 fact cases');
for (const f of prep.facts) {
    const s = pool[f.k];
    const P0 = s.match(/^.*?, (\w+) went/)[1], F0 = s.match(/ showed the \w+ \w+ to (\w+)\./)[1];
    ok(f.P === P0 && f.F === F0 && s.startsWith(f.prefix) && f.prefix.endsWith(' to'), `story ${f.k}: cast and prefix`);
    ok(f.toldText === `${F0} is ${P0}'s friend. ${f.prefix}`, 'told text');
    ok(f.insertedText.includes(`. ${P0} asked ${F0} for help. `) && f.insertedText.replace(` ${P0} asked ${F0} for help.`, '') === f.prefix, 'inserted text');
    const Fid = tok.encode(` ${F0}`)[0];
    ok(prep.runs[f.k].ids[f.slot] === Fid, 'fact slot is the friend');
    for (const [k, text] of [['pPlain', f.prefix], ['pTold', f.toldText], ['pInserted', f.insertedText]]) ok(Math.abs(f[k] - sm64(logitsAt(enc(text)))[Fid]) < 1e-5, `story ${f.k} ${k}`);
}
const avg = steps.find(s => s.kind === 'factsum').avg;
console.log(`   facts: plain ${f3(avg.plain)} told ${f3(avg.told)} inserted ${f3(avg.inserted)}`);
ok(Math.abs(avg.told - avg.plain) < 0.02 && Math.abs(avg.inserted - avg.plain) < 0.02, 'the fact barely moves the probability');

/* 11. Misconception: 200 held-out stories. */
t0 = Date.now();
{
    const held = S.generateStories(400, 99).filter(s => !trainSet.has(s)).slice(0, 200);
    const gs = [];
    for (const st of held) {
        const ids = enc(st).slice(0, 64);
        const { logits } = G.forward(model, ids);
        const text = tok.decode(ids.slice(1));
        const seen = new Set();
        for (let i = 1; i < ids.length; i++) {
            if (!nameOf.has(ids[i])) continue;
            const n = nameOf.get(ids[i]);
            if (!seen.has(n) && seen.size) {
                const p = sm64(logits.data.subarray((i - 1) * V, i * V));
                gs.push({ top: p[argmax(p)], mass: nameIds.reduce((a, id) => a + p[id], 0) });
            }
            seen.add(n);
        }
        ok(text.length > 0, 'held story decoded');
    }
    const top = mean(gs.map(g => g.top)), mass = mean(gs.map(g => g.mass));
    console.log(`   misconception: ${gs.length} guess slots in ${held.length} stories, mean top ${top.toFixed(4)}, name mass ${mass.toFixed(4)} (${Date.now() - t0} ms)`);
    ok(held.length === 200 && gs.length === 190, `190 guess slots in 200 stories (${gs.length})`);
    ok(top.toFixed(2) === '0.14' && Math.round(100 * (1 - top)) === 86, 'card: 0.14 and 86%');
    ok((100 * mass).toFixed(1) === '98.5', 'card: 98.5%');
    ok(src.includes('At the 190 places in 200 held-out stories') && src.includes('got 0.14 on average') && src.includes('86% of its probability') && src.includes('98.5% of the time'), 'card text carries these numbers');
}

/* 12. SAMPLED: 100 stories from a bare newline with one createRng(11). */
t0 = Date.now();
{
    const rng = R.createRng(P.SAMPLED.seed);
    let verbatim = 0, full = 0, unseen = 0;
    const order = (xs, list) => [...new Set(xs)].sort((a, b) => list.indexOf(a) - list.indexOf(b));
    for (let k = 0; k < P.SAMPLED.n; k++) {
        const r = P.sampleFrom(model, [10], rng);
        const text = tok.decode(r.ids.slice(1)).replace(/\n$/, '').trim();
        if (trainSet.has(text)) verbatim++;
        const names = order(P.NAMES.filter(n => wordRe(n).test(text)), P.NAMES);
        const objs = P.OBJECTS.filter(o => wordRe(o).test(text)), places = P.PLACES.filter(o => wordRe(o).test(text));
        const combo = P.comboOf(text);
        ok(eq(combo, names.length >= 2 && objs.length && places.length ? [names[0], names[1], objs[0], places[0]] : null), `sample ${k}: comboOf`);
        if (!combo) continue;
        full++;
        if (!trainList.some(t => combo.every(w => wordRe(w).test(t)))) unseen++;
    }
    console.log(`   100 samples: verbatim ${verbatim}, full cast ${full}, unseen ${unseen} (${Date.now() - t0} ms)`);
    ok(verbatim === P.SAMPLED.verbatim && full === P.SAMPLED.full && unseen === P.SAMPLED.unseen, `SAMPLED constants ${verbatim}/${full}/${unseen}`);
}

/* 13. Quiz and the InCode snippet. */
const quizSrc = src.slice(src.indexOf('const quizQuestions = ') + 'const quizQuestions = '.length, src.indexOf('];', src.indexOf('const quizQuestions')) + 1);
const quiz = Function(`return ${quizSrc}`)();
ok(quiz.length === 3, '3 quiz questions');
quiz.forEach((q, k) => {
    ok(q.options.length === 4 && new Set(q.options).size === 4 && q.correct >= 0 && q.correct < 4, `quiz ${k}: 4 distinct options`);
    ok([q.question, q.explanation, ...q.options].every(s => clean(s) && !s.includes('\\')), `quiz ${k}: plain text`);
});
console.log(`   quiz answers at ${quiz.map(q => q.correct).join(', ')}`);
const code = src.slice(src.indexOf('const codeExample = `') + 21, src.indexOf('`;', src.indexOf('const codeExample')));
const py = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dsaverse-test-')), 'hallucinate-snippet.py');
fs.writeFileSync(py, code);
const printed = execFileSync('python', [py], { encoding: 'utf8' }).trim().split(/\r?\n/);
ok(eq(printed, ['Noah', '0.233']), `snippet prints ${printed}`);
ok(code.includes('# Noah: the text just says the name') && code.includes('# 0.233'), 'snippet comments quote what it prints');

H.done();
