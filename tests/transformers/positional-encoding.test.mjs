// Positional Encoding: sinusoid dot products depend only on the offset
// (against the closed form Σ cos(kωᵢ)), RoPE keeps norms and depends only on
// m − n (against explicit 2×2 rotations), no positions + no mask is exactly
// permutation-equivariant, prompts against the next step and shortcuts,
// learned-position similarity and POS_OFF re-measured.
import { slicePage, iconsIn, checker, tally, href, loadTinyGptFromDisk } from '../lib/harness.mjs';

const PAGE = 'app/transformers/positional-encoding/page.js';
const P = await slicePage(PAGE, {
    imports: [
        `import { forwardWith, nextTokenScore, sinusoidal, rope } from ${href('lib/ml/gptVariants.js')};`,
        `import { toRows, softmax } from ${href('lib/ml/tensor.js')};`,
    ],
    icons: iconsIn(PAGE),
    exports: ['generateSteps', 'predictFor', 'formulaFor', 'learnedSimilarity', 'reverseEarlier', 'PRESETS', 'PAIR_ASKS', 'POS_OFF', 'PE_D', 'ROPE_CASES', 'ROPE_Q16', 'ROPE_K16'],
});
const V = await import(JSON.parse(href('lib/ml/gptVariants.js')));
const S = await import(JSON.parse(href('lib/ml/stories.js')));
const { ok, close, clean, done } = checker('positional-encoding');
const model = await loadTinyGptFromDisk();

// 1) sinusoids: independent formula, and the dot product is Σ cos(kωᵢ)
const peRef = (p, d) => Array.from({ length: d }, (_, j) => { const i = Math.floor(j / 2), w = Math.pow(10000, -2 * i / d); return j % 2 ? Math.cos(p * w) : Math.sin(p * w); });
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
for (const d of [4, 8, 16, 64]) {
    for (let p = 0; p <= 60; p += 3) {
        ok(V.sinusoidal(p, d).every((x, j) => Math.abs(x - peRef(p, d)[j]) < 1e-12), `pe ${p} ${d}`);
        for (let k = 0; k <= 30; k++) {
            let closed = 0; for (let i = 0; i < d / 2; i++) closed += Math.cos(k * Math.pow(10000, -2 * i / d));
            ok(Math.abs(dot(peRef(p, d), peRef(p + k, d)) - closed) < 1e-9, () => `closed form p=${p} k=${k} d=${d}`);
        }
    }
}

// 2) RoPE: explicit rotation matrices, norms kept, only m − n matters
const ropeRef = (x, p) => { const d = x.length, out = []; for (let i = 0; i < d; i += 2) { const a = p * Math.pow(10000, -i / d); out.push(x[i] * Math.cos(a) - x[i + 1] * Math.sin(a), x[i] * Math.sin(a) + x[i + 1] * Math.cos(a)); } return out; };
let seed = 3; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 * 2 - 1; };
for (let t = 0; t < 300; t++) {
    const d = [2, 4, 16, 64][t % 4];
    const q = Array.from({ length: d }, rnd), k = Array.from({ length: d }, rnd);
    const m = t % 23, n = (t * 7) % 19, sh = (t * 5) % 31;
    ok(V.rope(q, m).every((x, i) => Math.abs(x - ropeRef(q, m)[i]) < 1e-12), 'rope formula');
    ok(Math.abs(Math.hypot(...V.rope(q, m)) - Math.hypot(...q)) < 1e-12, 'norm kept');
    const s0 = dot(V.rope(q, m), V.rope(k, n));
    ok(Math.abs(s0 - dot(V.rope(q, m + sh), V.rope(k, n + sh))) < 1e-9, 'shift invariance');
    ok(Math.abs(s0 - dot(q, ropeRef(k, n - m))) < 1e-9, 'relative form');
}
ok(Math.abs(dot(V.rope(P.ROPE_Q16, 5), V.rope(P.ROPE_K16, 2)) - dot(V.rope(P.ROPE_Q16, 9), V.rope(P.ROPE_K16, 6))) < 1e-12, '16D cases equal');

// 3) the tour on every preset
const T4 = tally(4);
const strategies = {
    smallest: (o) => o.map(x => x[1]).indexOf(Math.min(...o.map(x => x[1]))),
    largest: (o) => o.map(x => x[1]).indexOf(Math.max(...o.map(x => x[1]))),
    sameStart: (o, p) => o.findIndex(x => x[0] === p),
    sameEnd: (o, p, k) => o.findIndex(x => x[0] + x[1] === p + k),
    closestStart: (o, p) => { const ds = o.map(x => Math.abs(x[0] - p)); return ds.indexOf(Math.min(...ds)); },
    lowestStart: (o) => o.map(x => x[0]).indexOf(Math.min(...o.map(x => x[0]))),
    highestEnd: (o) => { const e = o.map(x => x[0] + x[1]); return e.indexOf(Math.max(...e)); },
    offsetNearest5: (o) => { const ds = o.map(x => Math.abs(x[1] - 5)); return ds.indexOf(Math.min(...ds)); },
};
for (let pi = 0; pi < P.PRESETS.length; pi++) {
    const ids = model.tokenizer.encode(P.PRESETS[pi].text);
    const steps = P.generateSteps(model, pi);
    // exact permutation equivariance with no positions and no mask, every row
    const rev = P.reverseEarlier(ids);
    const a = V.forwardWith(model, ids, { positions: false, mask: false }), b = V.forwardWith(model, rev, { positions: false, mask: false });
    const n = ids.length, map = [...Array(n - 1).keys()].reverse().concat([n - 1]);
    let m = 0;
    for (let i = 0; i < n; i++) for (let c = 0; c < 64; c++) m = Math.max(m, Math.abs(a.final.data[map[i] * 64 + c] - b.final.data[i * 64 + c]));
    ok(m < 1e-4, () => `equivariance ${m}`);
    const bag = steps.filter(s => s.kind === 'bag');
    console.log('  preset', pi, 'logit diffs', bag.map(s => s.bagDiff.toPrecision(3)).join(' '));
    ok(bag.length === 2 && bag[0].bagDiff < 1e-4 && bag[1].bagDiff > 0.1, () => `bag diffs ${bag.map(s => s.bagDiff)}`);
    let asked = 0;
    steps.forEach((s, i) => {
        ok(clean(s.explanation), () => `explanation ${pi}/${i}: ${s.explanation}`);
        const f = P.formulaFor(s);
        if (f) ok(clean(f), 'formula');
        if (s.kind === 'rope') ok(Math.abs(s.s16 - dot(ropeRef(P.ROPE_Q16, s.m), ropeRef(P.ROPE_K16, s.n))) < 1e-9, 'rope 16D');
        if (s.kind === 'learned') {
            const wpe = model.tensors.wpe;
            const row = (p) => Array.from(wpe.data.subarray(p * 64, (p + 1) * 64));
            const cs = (x, y) => dot(x, y) / Math.sqrt(dot(x, x) * dot(y, y));
            [1, 5, 10, 20].forEach(k => {
                const v = []; for (let p = 0; p + k < 64; p++) v.push(cs(row(p), row(p + k)));
                ok(close(s.sim.byK[k].mean, v.reduce((x, y) => x + y, 0) / v.length, 1e-9) && close(s.sim.byK[k].lo, Math.min(...v), 1e-9) && close(s.sim.byK[k].hi, Math.max(...v), 1e-9), `learned k=${k}`);
            });
            ok(s.sim.byK[1].mean > s.sim.byK[10].mean && s.sim.byK[10].mean > s.sim.byK[20].mean, 'decays');
        }
        const pr = P.predictFor(s, steps[i + 1]);
        if (!pr) return;
        asked++;
        const nx = steps[i + 1];
        ok(nx.kind === 'pair' && nx.p === s.p && nx.k === s.k, 'prompt precedes its reveal');
        ok(new Set(pr.options).size === 4 && pr.options.every(clean) && clean(pr.question) && clean(pr.because), 'prompt text');
        const ref = dot(peRef(s.p, P.PE_D), peRef(s.p + s.k, P.PE_D));
        const truth = s.opts.map(([x, o]) => dot(peRef(x, P.PE_D), peRef(x + o, P.PE_D)));
        const same = truth.map((t, z) => Math.abs(t - ref) < 1e-9 ? z : -1).filter(z => z >= 0);
        ok(same.length === 1 && same[0] === pr.correct, () => `same ${same} vs ${pr.correct}`);
        ok(truth.every((t, z) => z === pr.correct || Math.abs(t - ref) >= 0.3), 'distractors differ');
        ok(nx.dots.every((t, z) => Math.abs(t - truth[z]) < 1e-9), 'reveal dots');
        ok(pr.options[pr.correct] === `positions ${s.opts[pr.correct][0]} and ${s.opts[pr.correct][0] + s.opts[pr.correct][1]}`, 'label');
        T4.add(pr.correct, Object.fromEntries(Object.entries(strategies).map(([k, fn]) => [k, fn(s.opts, s.p, s.k)])));
    });
    ok(asked === 4, 'four prompts');
    const rc = steps.filter(s => s.kind === 'rope');
    ok(Math.abs(rc[0].score - rc[1].score) < 1e-12 && Math.abs(rc[0].score - rc[2].score) > 0.05, 'rope cases');
}
const rep = T4.report('pair prompts');
ok(rep.best <= 25.01, 'buttons');
for (const [k, v] of Object.entries(rep.strategies)) ok(v <= 25.01, `strategy ${k} ${v}`);

// 4) POS_OFF re-measured
{
    const stories = S.generateStories(P.POS_OFF.stories, 31).map(s => model.tokenizer.encode(s).slice(0, 64));
    let n = 0; const ls = [0, 0], acc = [0, 0];
    for (const ids of stories) [true, false].forEach((positions, k) => { const s = V.nextTokenScore(V.forwardWith(model, ids, { positions }).logits, ids); ls[k] += s.loss * s.n; acc[k] += s.accuracy * s.n; if (!k) n += s.n; });
    ok(n === P.POS_OFF.tokens, `tokens ${n}`);
    [0, 1].forEach(k => { ok((ls[k] / n).toFixed(3) === P.POS_OFF.loss[k].toFixed(3), `loss ${k}`); ok((acc[k] / n).toFixed(3) === P.POS_OFF.acc[k].toFixed(3), `acc ${k}`); });
}
done();
