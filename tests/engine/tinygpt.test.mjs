// The browser's tiny GPT against PyTorch's reference output, plus the
// sampling helpers against their definitions.
//   node tinygpt.test.mjs <repoRoot>
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const root = process.argv[2];
const imp = (p) => import(pathToFileURL(`${root}/${p}`).href);
const G = await imp('lib/ml/tinyGpt.js');
const T = await imp('lib/ml/tensor.js');
const { createRng } = await imp('lib/random.js');

let checks = 0, failures = 0, worst = 0, worstAttn = 0;
const ok = (c, m) => { checks++; if (!c) { failures++; if (failures < 20) console.log('FAIL', m); } };

const dir = `${root}/public/models/tiny-gpt`;
const buf = readFileSync(`${dir}/weights.bin`);
const model = G.buildTinyGpt(
    JSON.parse(readFileSync(`${dir}/model.json`, 'utf8')),
    buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    JSON.parse(readFileSync(`${dir}/tokenizer.json`, 'utf8')),
);
const ref = JSON.parse(readFileSync(`${root}/scripts/ml/fixtures/tiny-gpt-reference.json`, 'utf8'));

for (const p of ref.prompts) {
    ok(JSON.stringify(model.tokenizer.encode(p.text)) === JSON.stringify(p.ids), `tokenizer ids for ${p.text}`);
    const out = G.forward(model, p.ids);
    for (let i = 0; i < p.ids.length; i++) {
        const mine = T.row(out.logits, i);
        mine.forEach((x, j) => { const d = Math.abs(x - p.logits[i][j]); worst = Math.max(worst, d); ok(d < 1e-3, `logit ${i},${j}`); });
    }
    out.blocks.forEach((b, l) => b.heads.forEach((h, hi) => {
        const want = p.attention[l][hi];
        for (let i = 0; i < p.ids.length; i++) for (let j = 0; j < p.ids.length; j++) {
            const d = Math.abs(T.get(h.weights, i, j) - want[i][j]);
            worstAttn = Math.max(worstAttn, d);
            ok(d < 1e-4, `attention l${l} h${hi} ${i},${j}`);
            if (j > i) ok(T.get(h.weights, i, j) === 0, 'causal: future weight exactly 0');
        }
    }));
    // The fast path (last position only) agrees with the full pass.
    const fast = G.forward(model, p.ids, { capture: false });
    const last = T.row(out.logits, p.ids.length - 1);
    T.row(fast.logits, 0).forEach((x, j) => ok(Math.abs(x - last[j]) < 1e-12, 'fast path = full pass'));
}

// Sampling helpers against their definitions.
const rng = createRng(3);
for (let t = 0; t < 500; t++) {
    const n = rng.int(2, 30);
    const probs = T.softmax(Array.from({ length: n }, () => rng.normal(0, 2)));
    const k = rng.int(1, n);
    const tk = G.filterTopK(probs, k);
    ok(tk.filter(x => x > 0).length === k, 'top-k keeps exactly k');
    ok(Math.abs(tk.reduce((s, x) => s + x, 0) - 1) < 1e-12, 'top-k renormalised');
    const sorted = [...probs].sort((a, b) => b - a);
    ok(tk.every((x, i) => x === 0 || probs[i] >= sorted[k - 1]), 'top-k keeps the largest');
    const p = rng.next();
    const tp = G.filterTopP(probs, p);
    const kept = tp.map((x, i) => (x > 0 ? probs[i] : 0));
    const mass = kept.reduce((s, x) => s + x, 0);
    const count = kept.filter(x => x > 0).length;
    ok(mass >= p - 1e-12, 'top-p reaches p');
    const smaller = sorted.slice(0, count - 1).reduce((s, x) => s + x, 0);
    ok(count === 1 || smaller < p, 'top-p set is the smallest that reaches p');
}
// Seeded generation is reproducible and stays inside the context window.
const prompt = model.tokenizer.encode('Mia found a red ball under a tree. She');
const a = G.generate(model, prompt, createRng(5), { maxTokens: 30 });
const b = G.generate(model, prompt, createRng(5), { maxTokens: 30 });
ok(JSON.stringify(a.ids) === JSON.stringify(b.ids), 'same seed, same text');
console.log('sample:', model.tokenizer.decode(a.ids).trim());
console.log('greedy:', model.tokenizer.decode(G.generate(model, prompt, createRng(1), { greedy: true, maxTokens: 30 }).ids).trim());
const long = G.generate(model, model.tokenizer.encode('One day,'), createRng(9), { maxTokens: 120, stopAtNewline: false });
ok(long.ids.length > 64, 'generation slides past the 64-token window');

console.log(`${checks} checks, ${failures} failures; worst logit gap ${worst.toExponential(2)}, worst attention gap ${worstAttn.toExponential(2)}`);
process.exit(failures ? 1 : 0);
