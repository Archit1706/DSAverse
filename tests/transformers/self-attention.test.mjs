// Self-Attention page: slices the real pure code out of page.js (everything
// above quizQuestions, imports stripped), runs it on the real tiny GPT, and
// checks every number against an independent recomputation, plus the
// predict prompts against the next step.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
const root = process.argv[2];
const url = (p) => JSON.stringify(pathToFileURL(path.join(root, p)).href);
const src = fs.readFileSync(path.join(root, 'app/transformers/self-attention/page.js'), 'utf8');
const pure = src.slice(0, src.indexOf('const quizQuestions'))
    .replace(/^"use client";/m, '')
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];\s*$/gm, '');
const icons = ['Type', 'KeyRound', 'Calculator', 'Percent', 'Blend', 'Grid3x3', 'LayoutGrid'];
const mod = [
    `import { loadTinyGpt, forward } from ${url('lib/ml/tinyGpt.js')};`,
    `import { get, row, dot, argmax, softmax } from ${url('lib/ml/tensor.js')};`,
    `const ${icons.map(i => `${i} = null`).join(', ')};`,
    pure,
    'export { generateSteps, predictFor, formulaFor, PRESETS, LAYER, HEAD, NAMES, PRONOUNS, ACTS };',
].join('\n');
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dsaverse-test-')), 'self-attention-sliced.mjs');
fs.writeFileSync(tmp, mod);
const P = await import(pathToFileURL(tmp).href + '?' + Date.now());
const G = await import(pathToFileURL(path.join(root, 'lib/ml/tinyGpt.js')).href);
const { generateStories } = await import(pathToFileURL(path.join(root, 'lib/ml/stories.js')).href);

const dir = path.join(root, 'public/models/tiny-gpt');
const buf = fs.readFileSync(path.join(dir, 'weights.bin'));
const model = G.buildTinyGpt(JSON.parse(fs.readFileSync(path.join(dir, 'model.json'), 'utf8')),
    buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), JSON.parse(fs.readFileSync(path.join(dir, 'tokenizer.json'), 'utf8')));

let checks = 0, fails = 0;
const ok = (c, msg) => { checks++; if (!c) { fails++; if (fails < 25) console.log('FAIL', msg); } };
const close = (a, b, tol = 1e-5) => Math.abs(a - b) <= tol * (1 + Math.abs(b));

// Independent attention for one head, in float64 from the layer's Q/K/V.
function headByHand(blk, h, T) {
    const hd = 16, lo = h * hd;
    const sl = (m, i) => Array.from(m.data.subarray(i * m.cols + lo, i * m.cols + lo + hd));
    const q = [], k = [], v = [];
    for (let i = 0; i < T; i++) { q.push(sl(blk.q, i)); k.push(sl(blk.k, i)); v.push(sl(blk.v, i)); }
    const raw = q.map(qi => k.map(kj => qi.reduce((s, x, n) => s + x * kj[n], 0)));
    const w = raw.map((r, i) => {
        const vis = r.slice(0, i + 1).map(x => x / 4);
        const m = Math.max(...vis);
        const e = vis.map(x => Math.exp(x - m));
        const z = e.reduce((a, b) => a + b, 0);
        return r.map((_, j) => (j <= i ? e[j] / z : 0));
    });
    const out = w.map(wi => Array.from({ length: hd }, (_, c) => wi.reduce((s, x, j) => s + x * v[j][c], 0)));
    return { q, k, v, raw, w, out };
}

// Inputs: the four presets as shipped, then generated stories cut just
// after a pronoun so the focus token is the one the tour is built around.
const presetCount = P.PRESETS.length;
const stories = generateStories(400, 2024);
for (const s of stories) {
    const ids = model.tokenizer.encode(s);
    let cut = -1;
    for (let i = 6; i < Math.min(ids.length, 40); i++) {
        const t = (model.tokenizer.tokenText(ids[i]) ?? '').trim();
        if (P.PRONOUNS.has(t)) cut = i;
    }
    if (cut < 0) continue;
    const text = model.tokenizer.decode(ids.slice(0, cut + 1));
    if (model.tokenizer.encode(text).length !== cut + 1) continue;    // re-tokenises differently
    P.PRESETS.push({ label: `story ${P.PRESETS.length}`, text });
    if (P.PRESETS.length >= presetCount + 300) break;
}
console.log(`inputs: ${presetCount} presets + ${P.PRESETS.length - presetCount} stories`);

const stats = { all: newStats(), presets: newStats() };
function newStats() { return { rows: 0, skipped: 0, prompts: 0, button: [0, 0, 0, 0] }; }
const lengths = new Set();
let pronounFound = 0, pronounCases = 0;

for (let p = 0; p < P.PRESETS.length; p++) {
    const steps = P.generateSteps(model, p);
    lengths.add(steps.length);
    const T = steps[0].T;
    const blk = steps[0].run.blocks[P.LAYER];
    const hh = blk.heads[P.HEAD];
    const by = headByHand(blk, P.HEAD, T);
    const ids = model.tokenizer.encode(P.PRESETS[p].text);
    ok(T === ids.length && steps.every(s => s.T === T), `T ${p}`);

    // the engine's head against the hand computation
    for (let i = 0; i < T; i++) {
        let sum = 0;
        for (let j = 0; j < T; j++) {
            const w = G.forward === null ? 0 : hh.weights.data[i * T + j];
            sum += w;
            if (j > i) ok(w === 0 && hh.scores.data[i * T + j] === -Infinity, `mask ${p} ${i} ${j}`);
            else {
                ok(close(hh.scores.data[i * T + j], by.raw[i][j] / 4, 1e-4), `score ${p} ${i} ${j}`);
                ok(close(w, by.w[i][j], 1e-4), `weight ${p} ${i} ${j}: ${w} vs ${by.w[i][j]}`);
            }
        }
        ok(close(sum, 1, 1e-5), `row sum ${p} ${i}`);
        for (let c = 0; c < 16; c++) ok(close(hh.out.data[i * 16 + c], by.out[i][c], 1e-3), `out ${p} ${i} ${c}`);
    }

    // acts in order, all seven present, step kinds as designed
    ok(steps.every((s, n) => n === 0 || s.act >= steps[n - 1].act), `act order ${p}`);
    ok(new Set(steps.map(s => s.act)).size === P.ACTS.length, `all acts ${p}`);
    ok(steps.every(s => s.actName === P.ACTS[s.act - 1].label), `act names ${p}`);

    // the focus token is the last pronoun
    const texts = ids.map(id => (model.tokenizer.tokenText(id) ?? '').trim());
    let focus = T - 1;
    for (let i = T - 1; i >= 0; i--) if (P.PRONOUNS.has(texts[i])) { focus = i; break; }
    const firstSoft = steps.find(s => s.kind === 'softmax');
    ok(firstSoft.query === focus, `focus ${p}`);
    const fArg = by.w[focus].slice(0, focus + 1).indexOf(Math.max(...by.w[focus].slice(0, focus + 1)));
    pronounCases++;
    if (P.NAMES.has(texts[fArg])) pronounFound++;

    // dot steps: raw = q · k by hand, score = raw / 4, first is the argmax key
    const dots = steps.filter(s => s.kind === 'dot');
    ok(dots.length === 2, `two dot steps ${p}`);
    ok(dots[0].key === fArg, `first dot step is the winner ${p}`);
    ok(dots[1].key !== dots[0].key, `second dot step is a different key ${p}`);
    for (const s of dots) {
        ok(close(s.raw, by.raw[s.query][s.key], 1e-4), `raw ${p}`);
        ok(close(s.score, s.raw / 4, 1e-12), `score = raw/4 ${p}`);
        ok(close(s.score, hh.scores.data[s.query * T + s.key], 1e-5), `dot score matches matrix ${p}`);
    }

    // other queries: never the focus, never before position 4, distinct,
    // in sentence order, and they include the sharpest and flattest rows
    const rowsAfter = steps.filter(s => s.act === 6 && s.kind === 'row').map(s => s.query);
    ok(rowsAfter.every(i => i !== focus && i >= 4 && i < T) && new Set(rowsAfter).size === rowsAfter.length, `other queries ${p}: ${rowsAfter}`);
    ok(rowsAfter.every((x, n) => n === 0 || x > rowsAfter[n - 1]), `other queries in order ${p}`);
    const topOf = (i) => Math.max(...by.w[i].slice(0, i + 1));
    const cands = []; for (let i = 4; i < T; i++) if (i !== focus) cands.push(topOf(i));
    const chosen = rowsAfter.map(topOf);
    ok(close(Math.max(...chosen), Math.max(...cands), 1e-4) && close(Math.min(...chosen), Math.min(...cands), 1e-4), `sharpest and flattest ${p}`);
    ok(rowsAfter.length === Math.min(3, cands.length), `three other rows ${p}`);

    // softmax explanations quote the real winner and its percentage
    for (const s of steps.filter(x => x.kind === 'softmax')) {
        const w = by.w[s.query].slice(0, s.query + 1);
        const best = w.indexOf(Math.max(...w));
        ok(s.explanation.includes(`${Math.round(w[best] * 100)}%`), `softmax pct ${p}: ${s.explanation}`);
    }

    // no broken strings anywhere
    for (const s of steps) {
        ok(!/undefined|NaN|Infinity|\[object/.test(s.explanation), `bad explanation ${p}: ${s.explanation}`);
        const tex = P.formulaFor(s);
        ok(typeof tex === 'string' && tex.length > 10 && !/undefined|NaN|Infinity(?!\})|\[object/.test(tex.replace(/\\infty/g, '')), `bad tex ${p}: ${tex}`);
        if (s.kind === 'softmax') {
            // the formula's final number is the winner's weight
            const w = by.w[s.query].slice(0, s.query + 1);
            const best = w.indexOf(Math.max(...w));
            const last = Number(tex.slice(tex.lastIndexOf('=') + 1).trim());
            ok(Math.abs(last - w[best]) < 6e-4, `softmax tex value ${p}: ${last} vs ${w[best]}`);
        }
    }

    // predict prompts
    for (let n = 0; n < steps.length - 1; n++) {
        const s = steps[n], nx = steps[n + 1];
        const pr = P.predictFor(s, nx);
        if (nx.kind !== 'softmax') { ok(pr === null, `no prompt before ${nx.kind}`); continue; }
        const i = nx.query;
        const w = by.w[i].slice(0, i + 1);
        const best = w.indexOf(Math.max(...w));
        const truth = [0.3, 0.6, 0.9].filter(c => w[best] >= c).length;
        const nearEdge = [0.3, 0.6, 0.9].some(c => Math.abs(w[best] - c) < 0.04 + 1e-4);
        for (const st of p < presetCount ? [stats.all, stats.presets] : [stats.all]) st.rows++;
        if (!pr) {
            ok(nearEdge, `prompt skipped away from an edge ${p} ${i}: ${w[best]}`);
            for (const st of p < presetCount ? [stats.all, stats.presets] : [stats.all]) st.skipped++;
            continue;
        }
        ok(!([0.3, 0.6, 0.9].some(c => Math.abs(w[best] - c) < 0.04 - 1e-4)), `prompt asked at an edge ${w[best]}`);
        ok(pr.options.length === 4 && new Set(pr.options).size === 4, `options ${pr.options}`);
        ok(pr.correct === truth, `correct bucket ${p} ${i}: ${pr.correct} vs ${truth} (w ${w[best]})`);
        ok(pr.question.includes(`“${texts[best] || '␣'}” has the top score`), `question names the winner ${p}: ${pr.question}`);
        ok(pr.because.includes(`${Math.round(w[best] * 100)}%`), `because gives the weight ${p}: ${pr.because}`);
        ok(![pr.question, pr.because, ...pr.options].some(x => /undefined|NaN|Infinity/.test(x)), 'clean prompt');
        // the softmax step the prompt hides really reveals the answer
        ok(nx.explanation.includes(`${Math.round(w[best] * 100)}%`) && nx.explanation.includes(`“${texts[best] || '␣'}”`), `reveal names the winner ${p}`);

        for (const st of p < presetCount ? [stats.all, stats.presets] : [stats.all]) {
            st.prompts++;
            st.button[pr.correct]++;
        }
    }
}

// the unscaled break: scores exactly 4x, and rows sharper on average
{
    const ids = model.tokenizer.encode(P.PRESETS[0].text);
    const a = G.forward(model, ids), b = G.forward(model, ids, { unscaled: true });
    const T = ids.length;
    let sharpA = 0, sharpB = 0;
    for (let l = 0; l < 3; l++) for (let h = 0; h < 4; h++) {
        const ha = a.blocks[l].heads[h], hb = b.blocks[l].heads[h];
        if (l === 0) for (let x = 0; x < T * T; x++) if (Number.isFinite(ha.scores.data[x])) ok(close(hb.scores.data[x], 4 * ha.scores.data[x], 1e-5), 'unscaled is 4x in layer 1');
        for (let i = 1; i < T; i++) {
            sharpA += Math.max(...ha.weights.data.slice(i * T, i * T + i + 1));
            sharpB += Math.max(...hb.weights.data.slice(i * T, i * T + i + 1));
        }
    }
    ok(sharpB > sharpA, `unscaled is sharper: ${sharpB} vs ${sharpA}`);
    console.log(`mean max weight: scaled ${(sharpA / (12 * (T - 1))).toFixed(3)}, unscaled ${(sharpB / (12 * (T - 1))).toFixed(3)}`);
}

ok(lengths.size >= 1 && [...lengths].every(n => n >= 12 && n <= 18), `step counts ${[...lengths]}`);
// The buckets are in a fixed order, so the best fixed button is also the
// best fixed label. Chance is 25%.
const report = (name, st) => {
    const r = (n, d = st.prompts) => (d ? (100 * n / d).toFixed(1) + '%' : 'n/a');
    console.log(`${name}: ${st.prompts} prompts (${st.skipped} of ${st.rows} rows skipped at a bucket edge); per bucket ${st.button.map(n => r(n)).join(' ')}; best fixed answer ${r(Math.max(...st.button))} (chance 25%)`);
};
report('presets', stats.presets);
report('all inputs', stats.all);
console.log(`pronoun focus lands on a name: ${pronounFound}/${pronounCases}`);
console.log(`self-attention: ${checks} checks, ${fails} failures; steps per tour ${[...lengths].sort((a, b) => a - b).join(', ')}`);
process.exit(fails ? 1 : 0);
