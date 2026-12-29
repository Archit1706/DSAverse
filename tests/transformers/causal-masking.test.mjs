// Causal Masking: masked weights exactly 0, edits change exactly outputs
// j..T with the mask and all T without, prompts against the next step and
// an independent count, prefix equality, the CAUSAL constants re-measured.
import { slicePage, iconsIn, checker, tally, href, loadTinyGptFromDisk } from '../lib/harness.mjs';

const PAGE = 'app/transformers/causal-masking/page.js';
const P = await slicePage(PAGE, {
    imports: [
        `import { forwardWith, nextTokenScore } from ${href('lib/ml/gptVariants.js')};`,
        `import { toRows } from ${href('lib/ml/tensor.js')};`,
        `import { generateStories } from ${href('lib/ml/stories.js')};`,
    ],
    icons: iconsIn(PAGE),
    exports: ['generateSteps', 'predictFor', 'formulaFor', 'editEffect', 'editPlan', 'PRESETS', 'CAUSAL', 'SWAPS', 'LAYER', 'HEAD'],
});
const V = await import(JSON.parse(href('lib/ml/gptVariants.js')));
const S = await import(JSON.parse(href('lib/ml/stories.js')));
const { ok, clean, done } = checker('causal-masking');
const model = await loadTinyGptFromDisk();

ok(P.SWAPS.every(w => model.tokenizer.encode(w).length === 1), 'swaps are single tokens');

const T = tally(4);
const ranks = [0, 0, 0, 0];
for (let pi = 0; pi < P.PRESETS.length; pi++) {
    const steps = P.generateSteps(model, pi);
    const ids = model.tokenizer.encode(P.PRESETS[pi].text);
    const n = ids.length;
    // masked weights are exactly zero above the diagonal, in every head of every layer
    const run = V.forwardWith(model, ids);
    run.blocks.forEach(b => b.heads.forEach(h => {
        for (let i = 0; i < n; i++) {
            let sum = 0;
            for (let j = 0; j < n; j++) { const w = h.weights.data[i * n + j]; if (j > i) ok(w === 0, 'future weight exactly 0'); sum += w; }
            ok(Math.abs(sum - 1) < 1e-5, 'row sums to 1');
        }
    }));
    const plans = P.editPlan(n, pi);
    ok(new Set(plans.map(p => p.kind)).size === 4, 'four kinds');
    ok(plans.every(p => p.j >= 2 && p.j <= n - 1 && p.j - 1 !== n - p.j && n - p.j + 1 !== p.j - 1), () => `plan js ${plans.map(p => p.j)} for T ${n}`);
    steps.forEach((s, i) => {
        ok(clean(s.explanation), () => `explanation ${pi}/${i}: ${s.explanation}`);
        const f = P.formulaFor(s);
        if (f) ok(clean(f), 'formula');
        if (s.kind === 'edit') {
            // independent: recompute the edited forward pass and count changes
            const a = V.forwardWith(model, ids, { mask: s.mask }), b = V.forwardWith(model, s.e.edited, { mask: s.mask });
            const ch = ids.map((_, p) => { let m = 0; for (let c = 0; c < 640; c++) m = Math.max(m, Math.abs(a.logits.data[p * 640 + c] - b.logits.data[p * 640 + c])); return m; });
            const expect = s.mask ? ids.map((_, p) => p >= s.j - 1) : ids.map(() => true);
            ok(ch.every((m, p) => (m > 0) === expect[p]), () => `edit pattern mask=${s.mask} j=${s.j}`);
            ok(s.e.edited.filter((x, p) => x !== ids[p]).length === 1 && s.e.u === s.j - 1, 'one token edited');
        }
        const pr = P.predictFor(s, steps[i + 1]);
        if (!pr) return;
        const nx = steps[i + 1];
        ok(nx.kind === 'edit' && nx.j === s.j && nx.mask === s.mask, 'prompt precedes its edit');
        ok(new Set(pr.options).size === 4 && pr.options.every(clean) && clean(pr.question) && clean(pr.because), 'prompt text');
        const sameAsk = /stay exactly the same/.test(pr.question);
        const truth = sameAsk ? n - nx.e.changed : nx.e.changed;
        ok(pr.options[pr.correct] === `${truth} outputs`, () => `answer ${pr.options[pr.correct]} vs ${truth}`);
        const vals = pr.options.map(o => parseInt(o, 10));
        const order = vals.map((v, k) => [v, k]).sort((x, y) => y[0] - x[0]).map(x => x[1]);
        ranks[order.indexOf(pr.correct)]++;
        T.add(pr.correct, {
            'largest': order[0], 'second': order[1], 'third': order[2], 'smallest': order[3],
            'T − j + 1 (the rule, ignoring mask and wording)': vals.indexOf(n - s.j + 1),
        });
    });
    // prefix equality, in the page's own step and for every prefix
    const full = V.forwardWith(model, ids);
    for (let L = 1; L <= n; L++) {
        const pre = V.forwardWith(model, ids.slice(0, L));
        let m = 0;
        for (let c = 0; c < 640; c++) m = Math.max(m, Math.abs(pre.logits.data[(L - 1) * 640 + c] - full.logits.data[(L - 1) * 640 + c]));
        ok(m === 0, () => `prefix ${L} differs by ${m}`);
    }
    ok(steps.find(s => s.kind === 'prefix').diff === 0, 'prefix step');
}
const rep = T.report('edit prompts');
console.log('answer rank counts', ranks.join(' '));
ok(T.total === 16, 'four per tour');
ok(rep.best <= 25.01, 'buttons even');
for (const [k, v] of Object.entries(rep.strategies)) if (!k.startsWith('T − j')) ok(v <= 25.01, `strategy ${k}`);

// CAUSAL constants re-measured
{
    const stories = S.generateStories(P.CAUSAL.stories, 11);
    const tk = model.tokenizer;
    let n = 0, ls = [0, 0], acc = [0, 0], ch = [0, 0];
    for (const st of stories) {
        const ids = tk.encode(st).slice(0, 64);
        [true, false].forEach((mask, k) => { const r = V.forwardWith(model, ids, { mask }); const s = V.nextTokenScore(r.logits, ids); ls[k] += s.loss * s.n; acc[k] += s.accuracy * s.n; if (!k) n += s.n; });
        const ed = ids.slice();
        ed[ed.length - 1] = ed[ed.length - 1] === tk.encode(' dog')[0] ? tk.encode(' cat')[0] : tk.encode(' dog')[0];
        [true, false].forEach((mask, k) => {
            const a = V.forwardWith(model, ids, { mask }), b = V.forwardWith(model, ed, { mask });
            for (let p = 0; p < ids.length - 1; p++) { let m = 0; for (let c = 0; c < 640; c++) m = Math.max(m, Math.abs(a.logits.data[p * 640 + c] - b.logits.data[p * 640 + c])); if (m > 0) ch[k]++; }
        });
    }
    const C = P.CAUSAL;
    ok(n === C.tokens, `tokens ${n}`);
    [0, 1].forEach(k => {
        ok((ls[k] / n).toFixed(3) === C.loss[k].toFixed(3), `loss ${k}`);
        ok((acc[k] / n).toFixed(3) === C.acc[k].toFixed(3), `acc ${k}`);
        ok(ch[k] === C.changed[k], `changed ${k}: ${ch[k]}`);
    });
}
done();
