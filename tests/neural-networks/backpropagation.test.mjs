// Backpropagation page: slices the real pure code out of page.js (everything
// above quizQuestions, imports stripped) and checks it against independent
// ground truth: hand-derived gradients, finite differences, and the next step.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
const root = process.argv[2];
const src = fs.readFileSync(path.join(root, 'app/neural-networks/backpropagation/page.js'), 'utf8');
const pure = src.slice(0, src.indexOf('const quizQuestions'))
    .replace(/^"use client";/m, '')
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];\s*$/gm, '');
const icons = ['ArrowRight', 'Sprout', 'Undo2', 'ScanSearch', 'TrendingDown'];
const mod = [
    `import { val } from ${JSON.stringify(pathToFileURL(path.join(root, 'lib/ml/autograd.js')).href)};`,
    `const ${icons.map(i => `${i} = null`).join(', ')};`,
    pure,
    'export { generateSteps, predictFor, formulaFor, lossOf, DEFAULTS, PARAM_KEYS, LEARNING_RATE };',
].join('\n');
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dsaverse-test-')), 'backprop-sliced.mjs');
fs.writeFileSync(tmp, mod);
const { generateSteps, predictFor, formulaFor, lossOf, DEFAULTS, PARAM_KEYS, LEARNING_RATE } = await import(pathToFileURL(tmp).href + '?' + Date.now());
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);

let checks = 0, fails = 0;
const ok = (c, msg) => { checks++; if (!c) { fails++; if (fails < 20) console.log('FAIL', msg); } };

// Hand-derived gradients for L = (v1 tanh(w1 x + b1) + v2 tanh(w2 x + b2) - y)^2
function handGrads(p) {
    const h1 = Math.tanh(p.w1 * p.x + p.b1), h2 = Math.tanh(p.w2 * p.x + p.b2);
    const e = p.v1 * h1 + p.v2 * h2 - p.y;
    const dy = 2 * e;
    const dz1 = dy * p.v1 * (1 - h1 * h1), dz2 = dy * p.v2 * (1 - h2 * h2);
    return { L: e * e, w1: dz1 * p.x, b1: dz1, w2: dz2 * p.x, b2: dz2, v1: dy * h1, v2: dy * h2, x: dz1 * p.w1 + dz2 * p.w2 };
}
const fmt3 = (v) => { const r = Number(v.toFixed(3)); return (Object.is(r, -0) ? 0 : r).toFixed(3).replace('-', '−'); };
const num = (s) => Number(s.replace('−', '-'));

let prompts = 0;
const buttonHits = [0, 0, 0, 0];
const strategyHits = { largestMagnitude: 0, smallestMagnitude: 0, mostNegative: 0, mostPositive: 0, secondLowest: 0, secondHighest: 0 };
const lengths = new Set();
const labelOf = { w1: 'w₁', b1: 'b₁', w2: 'w₂', b2: 'b₂', v1: 'v₁', v2: 'v₂', x: 'x' };

for (let trial = 0; trial < 600; trial++) {
    const rng = createRng(500 + trial);
    const p = trial === 0 ? { ...DEFAULTS } : Object.fromEntries(Object.keys(DEFAULTS).map(k => [k, Math.round((rng.next() * 4 - 2) * 10) / 10]));
    if (trial % 13 === 1) p.x = 0;                  // dead-input case
    if (trial % 17 === 2) { p.w2 = 2; p.b2 = 1.5; }  // saturated unit
    const steps = generateSteps(p);
    lengths.add(steps.length);
    const g = handGrads(p);

    const lastBack = [...steps].reverse().find(s => s.act === 3);
    const byLabel = Object.fromEntries(lastBack.nodes.map(n => [n.label, lastBack.grad[n.id]]));
    for (const k of [...PARAM_KEYS, 'x']) {
        ok(Math.abs(byLabel[labelOf[k]] - g[k]) < 1e-10 * (1 + Math.abs(g[k])), `grad ${k} trial ${trial}: ${byLabel[labelOf[k]]} vs ${g[k]}`);
    }
    ok(byLabel.L === 1, 'seed 1');
    ok(lastBack.nodes.every(n => typeof lastBack.grad[n.id] === 'number'), 'all nodes have grads');

    const check = steps.find(s => s.act === 4);
    for (const c of check.checks) {
        const k = Object.keys(labelOf).find(q => labelOf[q] === c.label);
        ok(Math.abs(c.backprop - g[k]) < 1e-10 * (1 + Math.abs(g[k])), `check backprop ${k}`);
        ok(Math.abs(c.numeric - g[k]) < 1e-6 * (1 + Math.abs(g[k])), `check numeric ${k} ${c.numeric} vs ${g[k]}`);
    }

    const upd = steps.find(s => s.act === 5);
    const q = { ...p };
    for (const k of PARAM_KEYS) q[k] = p[k] - LEARNING_RATE * g[k];
    ok(Math.abs(upd.L0 - g.L) < 1e-12 && Math.abs(upd.L1 - lossOf(q)) < 1e-12, `update losses ${trial}`);
    ok(upd.explanation.includes(upd.L1 < upd.L0 ? 'falls' : 'rises'), 'update verdict honest');
    const L1node = upd.nodes.find(n => n.label === 'L');
    ok(Math.abs(upd.data[L1node.id] - lossOf(q)) < 1e-12, 'update graph values');

    for (const s of steps) {
        ok(!/undefined|NaN|Infinity/.test(s.explanation), `bad explanation: ${s.explanation}`);
        const tex = formulaFor(s);
        ok(typeof tex === 'string' && !/undefined|NaN/.test(tex), `bad tex ${tex}`);
    }

    const finalGrad = lastBack.grad;
    for (let i = 0; i < steps.length - 1; i++) {
        const s = steps[i], n = steps[i + 1];
        if (n.act === 3) {
            const r = n.record;
            ok(Math.abs(r.contribution - r.upstream * r.local) < 1e-12, 'u×l');
            ok(Math.abs(r.total - ((r.before ?? 0) + r.contribution)) < 1e-12, 'accumulate');
            const parentId = n.activeEdge.to;
            ok(Math.abs(r.upstream - finalGrad[parentId]) < 1e-12, 'parent final before use');
            ok(s.grad[parentId] !== undefined && Math.abs(s.grad[parentId] - r.upstream) < 1e-12, 'upstream on screen');
        }
        const pr = predictFor(s, n);
        if (n.act === 3) {
            ok(pr !== null, 'prompt exists');
            prompts++;
            ok(pr.options.length === 4, `4 options ${pr.options}`);
            ok(new Set(pr.options).size === pr.options.length, `dup options ${pr.options}`);
            ok(pr.options[pr.correct] === fmt3(n.record.contribution), 'correct matches next step');
            ok(Math.abs(num(pr.options[pr.correct]) - n.record.upstream * n.record.local) < 6e-4, 'correct is u×l');
            ok(!pr.options.some(o => /NaN|undefined/.test(o)) && !/NaN|undefined/.test(pr.question + pr.because), 'clean prompt');
            buttonHits[pr.correct]++;
            const vals = pr.options.map(num);
            const mags = vals.map(Math.abs);
            const sorted = [...vals].sort((a, b) => a - b);
            const pick = {
                largestMagnitude: mags.indexOf(Math.max(...mags)),
                smallestMagnitude: mags.indexOf(Math.min(...mags)),
                mostNegative: vals.indexOf(sorted[0]),
                mostPositive: vals.indexOf(sorted[3]),
                secondLowest: vals.indexOf(sorted[1]),
                secondHighest: vals.indexOf(sorted[2]),
            };
            for (const k of Object.keys(pick)) if (pick[k] === pr.correct) strategyHits[k]++;
        } else ok(pr === null, 'no prompt off backward steps');
    }
}
ok(lengths.size === 1, `step count constant across numbers: ${[...lengths]}`);
const rate = (n) => (100 * n / prompts).toFixed(1) + '%';
console.log(`backpropagation: ${checks} checks, ${fails} failures; ${prompts} prompts; steps per tour ${[...lengths]}`);
console.log('best fixed button:', rate(Math.max(...buttonHits)), '| per button', buttonHits.map(rate).join(' '), '(chance 25%)');
console.log('value strategies:', Object.entries(strategyHits).map(([k, v]) => `${k} ${rate(v)}`).join(', '));
process.exit(fails ? 1 : 0);
