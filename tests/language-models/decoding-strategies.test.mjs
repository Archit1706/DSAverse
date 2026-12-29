// Decoding Strategies page: node decoding-strategies.test.mjs <repo root>
// Ground truth: an independent nucleus (sort, accumulate, stop), beam levels
// re-derived from fresh forward passes, sampling replayed with its own
// inverse-CDF walk, and every fixed number recomputed (tail rates over 40
// stories, the repetition penalty over 100 held-out stories, beam vs greedy
// over 112 prompts, greedy never looping). Slow: about four minutes.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { slicePage, loadModel, harness, clean, rateReport } from './_slice.mjs';

const root = process.argv[2] ?? process.cwd();
const H = harness('decoding-strategies');
const { ok } = H;
const { G, model } = await loadModel(root);
const S = await import(pathToFileURL(path.join(root, 'lib/ml/stories.js')).href);
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);
const P = await slicePage(root, 'app/language-models/decoding-strategies/page.js', {
    name: 'decoding-strategies',
    imports: [['{ nextToken, rankTokens, filterTopK, filterTopP, sampleToken }', 'lib/ml/tinyGpt.js'], ['{ softmax }', 'lib/ml/tensor.js'], ['{ createRng }', 'lib/random.js'], ['{ rankedChoices }', 'lib/ml/predictChoices.js']],
    icons: ['Compass', 'MousePointer2', 'Layers', 'ArrowBigRight', 'GitBranch', 'Dices', 'Scissors', 'Filter', 'Repeat', 'ListChecks', 'Wrench', 'Play'],
    exports: ['generateSteps', 'predictFor', 'formulaFor', 'nucleus', 'penalise', 'runPolicy', 'beamSearch', 'makeLogits', 'isSentenceEnd', 'isStoryEnd', 'PREFIX', 'TOP_P_PLAN', 'SEEDS', 'HOT', 'PENALTY'],
});
const tok = model.tokenizer, V = 640;
const enc = (s) => [10, ...tok.encode(s)];
const lastLogits = (ids) => { const w = ids.slice(-64); const { logits } = G.forward(model, w, { capture: false }); return Array.from(logits.data.subarray((logits.rows - 1) * V, logits.rows * V)); };
const sm = (z, T = 1) => { const s = z.map(v => v / T); const m = Math.max(...s); const e = s.map(v => Math.exp(v - m)); const t = e.reduce((a, b) => a + b, 0); return e.map(v => v / t); };
const order = (p) => p.map((_, i) => i).sort((a, b) => p[b] - p[a] || a - b);
const endS = (id) => /[.!?\n]/.test(tok.decode([id]));

/* 1. nucleus: smallest set reaching p, against an independent search over every size. */
const rng = createRng(5);
for (let t = 0; t < 600; t++) {
    const n = 2 + rng.int(0, 40);
    const raw = Array.from({ length: n }, () => Math.exp(rng.normal() * (0.3 + rng.next() * 3)));
    const tot = raw.reduce((a, b) => a + b, 0);
    const probs = raw.map(x => x / tot);
    const p = 0.05 + rng.next() * 0.95;
    const nu = P.nucleus(probs, p);
    const ord = order(probs);
    let size = 0;
    for (let k = 1; k <= n; k++) { if (ord.slice(0, k).reduce((a, i) => a + probs[i], 0) >= p) { size = k; break; } }
    ok(nu.kept === size, () => `nucleus size ${nu.kept} vs ${size}`);
    const without = ord.slice(0, size - 1).reduce((a, i) => a + probs[i], 0);
    ok(size === 1 || without < p, 'one fewer token falls short');
    const filtered = G.filterTopP(probs, p);
    ok(filtered.filter(x => x > 0).length === size, 'agrees with filterTopP');
}

/* 2. penalise against the CTRL rule. */
for (let t = 0; t < 200; t++) {
    const z = Array.from({ length: 30 }, () => rng.normal() * 3);
    const ids = Array.from({ length: 8 }, () => rng.int(0, 29));
    const th = 1 + rng.next() * 2;
    const out = P.penalise(z, ids, th);
    z.forEach((v, i) => ok(Math.abs(out[i] - (ids.includes(i) ? (v > 0 ? v / th : v * th) : v)) < 1e-12, 'penalty'));
}

/* 3. runPolicy: replay sampling with an independent inverse-CDF walk. */
const logitsOf = P.makeLogits(model);
for (const [policy, seed] of [[{}, 1], [{}, 2], [{ T: 1.5 }, 1], [{ topK: 5 }, 4], [{ topP: 0.9, T: 1.2 }, 7], [{ penalty: 1.5 }, 3], [{ greedy: true }, 1]]) {
    const r = P.runPolicy(tok, logitsOf, enc('One day,'), policy, seed);
    const g = createRng(seed);
    const ids = enc('One day,');
    let lp = 0;
    r.steps.forEach((st, k) => {
        const z = lastLogits(ids);
        const seen = new Set(ids);
        const th = policy.penalty ?? 1;
        const zp = z.map((v, i) => (th !== 1 && seen.has(i) ? (v > 0 ? v / th : v * th) : v));
        let probs = sm(zp, policy.T ?? 1);
        const ord = order(probs);
        let keep = new Set(policy.topK ? ord.slice(0, policy.topK) : ord);
        if (policy.topP && policy.topP < 1) {
            const kk = new Set(); let tot = 0;
            for (const i of ord) { if (!keep.has(i)) continue; kk.add(i); tot += probs[i]; if (tot >= policy.topP * [...keep].reduce((a, j) => a + probs[j], 0)) break; }
            keep = kk;
        }
        let pick;
        if (policy.greedy) pick = ord[0];
        else {
            const mass = [...keep].reduce((a, i) => a + probs[i], 0);
            let u = g.next();
            pick = -1;
            for (let i = 0; i < V; i++) { if (!keep.has(i)) continue; u -= probs[i] / mass; if (u < 0) { pick = i; break; } }
            if (pick < 0) pick = ord[0];
        }
        ok(st.chosen === pick, () => `policy ${JSON.stringify(policy)} seed ${seed} step ${k}: ${st.chosen} vs ${pick}`);
        const plain = sm(z);
        ok(Math.abs(st.pModel - plain[pick]) < 1e-6 && st.argmax === order(plain)[0], 'pModel and argmax');
        lp += Math.log(plain[pick]);
        ids.push(pick);
    });
    ok(Math.abs(lp - r.lp) < 1e-5, 'run log-probability');
    ok(endS(r.ids[r.ids.length - 1]) || r.steps.length === 16, 'run stops at a sentence end');
}

/* 4. beamSearch: every level's survivors are the top B of all candidates, recomputed. */
for (const [text, B] of [['One day,', 2], ['One day,', 3], ['After lunch, Ella', 3], ['Early one morning, Kai found a little', 2]]) {
    const b = P.beamSearch(tok, logitsOf, enc(text), B);
    let beams = [{ ids: enc(text), lp: 0, done: false }];
    b.levels.forEach((lv, d) => {
        const cands = [];
        beams.forEach(bm => {
            if (bm.done) { cands.push(bm); return; }
            const p = sm(lastLogits(bm.ids));
            for (const id of order(p).slice(0, B)) cands.push({ ids: [...bm.ids, id], lp: bm.lp + Math.log(p[id]), done: endS(id) });
        });
        cands.sort((x, y) => y.lp - x.lp);
        beams = cands.slice(0, B);
        const got = lv.cands.filter(c => c.kept).sort((x, y) => y.lp - x.lp);
        ok(got.length === beams.length && got.every((c, k) => c.ids.join() === beams[k].ids.join() && Math.abs(c.lp - beams[k].lp) < 1e-5), () => `beam ${text} B=${B} level ${d}`);
    });
    ok(beams.every(x => x.done) || b.levels.length === 16, 'beam finishes');
    const B1 = P.beamSearch(tok, logitsOf, enc(text), 1).best;
    const gr = P.runPolicy(tok, logitsOf, enc(text), { greedy: true }, 1);
    ok(B1.ids.join() === gr.ids.join(), 'beam with B = 1 is greedy');
}

/* 5. The tour. */
const steps = P.generateSteps(model);
const prompts = [];
steps.forEach((s, i) => {
    ok(clean(s.explanation), () => `explanation ${i}: ${s.explanation}`);
    ok(clean(P.formulaFor(s)), () => `formula ${i}: ${P.formulaFor(s)}`);
    if (s.bars) ok(new Set(s.bars.map(b => b.id)).size === s.bars.length, 'bar ids unique');
    const pr = P.predictFor(s, steps[i + 1]);
    if (pr) {
        prompts.push({ ...pr, meta: s });
        ok(clean(pr.question) && clean(pr.because) && pr.options.every(clean), 'prompt clean');
        ok(new Set(pr.options).size === 4 && pr.options.every(o => Number(o) >= 1), 'four distinct counts ≥ 1');
        const probs = sm(lastLogits(enc(P.PREFIX[s.prefix])));
        const ord = order(probs);
        let tot = 0, size = 0;
        for (const id of ord) { tot += probs[id]; size++; if (tot >= s.p) break; }
        ok(Number(pr.options[pr.correct]) === size, () => `prompt ${s.prefix} p=${s.p}: ${pr.options[pr.correct]} vs ${size}`);
        ok(pr.correct === s.slot, 'answer at its planned slot');
        const run = ord.slice(0, size).reduce((acc, id) => { acc.push((acc.at(-1) ?? 0) + probs[id]); return acc; }, []);
        ok(Math.abs(run[size - 1] - s.p) >= 0.01 && (size === 1 || Math.abs(run[size - 2] - s.p) >= 0.01), () => `prompt ${s.prefix} p=${s.p} clear of the edge`);
        const nx = steps[i + 1];
        ok(nx.reveal && nx.kept === size && nx.n === s.n, 'next step reveals the same set');
        // the rounded probabilities on screen give the same answer
        let r = 0, sizeR = 0;
        for (const row of s.rows) { r += Number(row.p.toFixed(3)); sizeR++; if (r >= s.p) break; }
        ok(sizeR === size, () => `rounded sum agrees for ${s.prefix} p=${s.p}`);
    }
    if (s.kind === 'seeds') ok(s.same, 'replayed seed is identical');
    if (s.kind === 'recap') s.rows.flat().forEach(x => ok(clean(x), 'recap'));
});
ok(prompts.length === 8, `8 prompts (${prompts.length})`);
const rate = rateReport('top-p count prompts', prompts, {
    'smallest option': () => 0,
    'largest option': () => 3,
    'count tokens with p ≥ 0.05': (p) => p.options.indexOf(String(p.meta.rows.filter(r => r.p >= 0.05).length)),
    'p ÷ top probability, rounded': (p) => p.options.indexOf(String(Math.max(1, Math.round(p.meta.p / p.meta.rows[0].p)))),
});
ok(rate.best <= rate.chance + 0.1, 'best fixed button within 10 points');
console.log(`tour: ${steps.length} steps`);
const beamFinal = steps.find(s => s.kind === 'beam-final');
ok(beamFinal.beam.best.lp > beamFinal.greedy.lp && beamFinal.beam.best.ids[beamFinal.beam.prompt] === beamFinal.greedy.steps[0].top[1].id, 'beam wins with the runner-up first token');
const swap = steps.find(s => s.kind === 'swap');
ok(swap.chosen !== swap.argmax, 'penalty changes a token');

/* 6. Fixed numbers. */
// tail rates at T = 1.5, with and without top-p 0.9, over 40 seeded stories
for (const [topP, want] of [[1, 13], [0.9, 0]]) {
    let withTail = 0;
    for (let seed = 1; seed <= 40; seed++) {
        const g = createRng(seed);
        const ids = enc('One day,');
        let tail = false;
        for (let k = 0; k < 70; k++) {
            const z = lastLogits(ids);
            const probs = G.filterTopP(sm(z, 1.5), topP);
            let u = g.next(), pick = -1;
            for (let i = 0; i < V; i++) { u -= probs[i]; if (u < 0) { pick = i; break; } }
            if (pick < 0) pick = order(probs)[0];
            if (sm(z)[pick] < 0.01) tail = true;
            ids.push(pick);
            if (tok.decode([pick]).includes('\n')) break;
        }
        if (tail) withTail++;
    }
    console.log(`T = 1.5, top-p ${topP}: ${withTail} of 40 stories with a token under 1%`);
    ok(withTail === want, `tail stories ${withTail} vs ${want}`);
}
// repetition penalty over 100 held-out stories
const NAMES = ['Mia', 'Sam', 'Leo', 'Ava', 'Noah', 'Zoe', 'Max', 'Lily', 'Ben', 'Ella', 'Omar', 'Nina', 'Theo', 'Ruby', 'Kai', 'Iris'];
const nameIds = new Set(NAMES.map(n => tok.encode(' ' + n)[0]));
for (const [th, want] of [[1, '0.976'], [2, '0.379']]) {
    let cn = 0, cp = 0;
    for (const st of S.generateStories(100, 99)) {
        const x = [10, ...tok.encode(st), 10].slice(0, 65);
        const { logits } = G.forward(model, x.slice(0, -1), { capture: true });
        for (let i = 0; i + 1 < x.length; i++) {
            if (!(nameIds.has(x[i + 1]) && x.slice(0, i + 1).includes(x[i + 1]))) continue;
            const z = Array.from(logits.data.subarray(i * V, (i + 1) * V));
            const seen = new Set(x.slice(0, i + 1));
            cp += sm(z.map((v, j) => (seen.has(j) && th !== 1 ? (v > 0 ? v / th : v * th) : v)))[x[i + 1]];
            cn++;
        }
    }
    ok(cn === 537 && (cp / cn).toFixed(3) === want, () => `penalty ${th}: ${cn} names, ${(cp / cn).toFixed(3)}`);
}
// beam (B = 3) vs greedy over 112 prompts, and greedy never looping
const OPEN = ['One day,', 'One morning,', 'Last week,', 'After lunch,', 'That evening,', 'On a sunny day,', 'Early one morning,'];
let better = 0, worse = 0, gain = 0, ended = 0, repeats = 0;
for (const o of OPEN) for (const n of NAMES) {
    const pr = enc(`${o} ${n}`);
    const b = P.beamSearch(tok, logitsOf, pr, 3).best;
    const g = P.runPolicy(tok, logitsOf, pr, { greedy: true }, 1);
    if (b.lp > g.lp + 1e-9) { better++; gain += b.lp - g.lp; } else if (b.ids.join() !== g.ids.join()) worse++;
    const story = P.runPolicy(tok, logitsOf, pr, { greedy: true }, 1, { maxTokens: 120, stop: P.isStoryEnd });
    const text = tok.decode(story.ids.slice(1));
    if (text.endsWith('\n')) ended++;
    const sents = text.trim().split(/(?<=[.!?])\s+/);
    if (new Set(sents).size < sents.length) repeats++;
}
console.log(`beam B=3 better ${better}/112, worse ${worse}, mean gain ${(gain / better).toFixed(3)}; greedy stories ended ${ended}/112, with a repeated sentence ${repeats}`);
ok(better === 81 && worse === 0 && (gain / better).toFixed(2) === '0.73', 'misconception: 81 of 112, never worse, 0.73');
ok(Math.abs(Math.exp(gain / better) - 2) < 0.1, '"about twice as likely"');
ok(ended === 112 && repeats === 0, 'greedy never loops');
// quiz 1
const qn = P.nucleus([0.5, 0.3, 0.15, 0.05], 0.9);
ok(qn.kept === 3, 'quiz: 3 tokens');
ok([0.5, 0.3, 0.15].map(x => (x / 0.95).toFixed(3)).join() === '0.526,0.316,0.158', 'quiz: renormalised values');

H.done();
