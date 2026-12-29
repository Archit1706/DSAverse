// Shared by the Language Models and RAG suites: slice the pure code out of a
// page.js (everything above `const quizQuestions`, imports stripped), inject
// the lib/ml imports it needs, stub the Lucide icons it references, and
// import the result as a module.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';

export const libUrl = (root, p) => JSON.stringify(pathToFileURL(path.join(root, p)).href);

export async function slicePage(root, rel, { imports = [], icons = [], exports = [], name }) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    const cut = src.indexOf('const quizQuestions');
    if (cut < 0) throw new Error(`${rel}: no quizQuestions`);
    const pure = src.slice(0, cut)
        .replace(/^"use client";/m, '')
        .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];\s*$/gm, '');
    const mod = [
        ...imports.map(([names, file]) => `import ${names} from ${libUrl(root, file)};`),
        icons.length ? `const ${icons.map(i => `${i} = null`).join(', ')};` : '',
        pure,
        `export { ${exports.join(', ')} };`,
    ].join('\n');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsaverse-test-'));
    fs.mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, `${name}.mjs`);
    fs.writeFileSync(tmp, mod);
    return import(pathToFileURL(tmp).href + '?' + Date.now());
}

const bin = (p) => { const b = fs.readFileSync(p); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

export async function loadModel(root) {
    const G = await import(pathToFileURL(path.join(root, 'lib/ml/tinyGpt.js')).href);
    const dir = path.join(root, 'public/models/tiny-gpt');
    const model = G.buildTinyGpt(JSON.parse(fs.readFileSync(path.join(dir, 'model.json'), 'utf8')), bin(path.join(dir, 'weights.bin')),
        JSON.parse(fs.readFileSync(path.join(dir, 'tokenizer.json'), 'utf8')));
    model.trainingLog = JSON.parse(fs.readFileSync(path.join(dir, 'training-log.json'), 'utf8'));
    return { G, model };
}

export async function loadVectors(root) {
    const E = await import(pathToFileURL(path.join(root, 'lib/ml/embeddings.js')).href);
    const dir = path.join(root, 'public/data/ml');
    return E.buildWordVectors(JSON.parse(fs.readFileSync(path.join(dir, 'glove.json'), 'utf8')), bin(path.join(dir, 'glove.bin')));
}

export async function loadRag(root) {
    const E = await import(pathToFileURL(path.join(root, 'lib/ml/embeddings.js')).href);
    const dir = path.join(root, 'public/data/ml');
    return E.buildRagData(JSON.parse(fs.readFileSync(path.join(dir, 'rag-corpus.json'), 'utf8')),
        JSON.parse(fs.readFileSync(path.join(dir, 'rag-minilm.json'), 'utf8')), bin(path.join(dir, 'rag-minilm.bin')));
}

export function harness(label) {
    let checks = 0, fails = 0;
    const ok = (c, msg) => { checks++; if (!c) { fails++; if (fails <= 25) console.log('FAIL', typeof msg === 'function' ? msg() : msg); } };
    const done = (extra = '') => {
        console.log(`${label}: ${checks} checks, ${fails} failures${extra ? '; ' + extra : ''}`);
        process.exit(fails ? 1 : 0);
    };
    return { ok, done, get checks() { return checks; }, get fails() { return fails; } };
}

export const BAD = /undefined|NaN|\[object|Infinity(?!\})/;
export const clean = (s) => typeof s === 'string' && s.length > 0 && !BAD.test(s.replace(/\\infty/g, ''));

/** Best fixed-button rate over prompts, and a table of strategy hit counts. */
export function rateReport(name, prompts, strategies = {}) {
    const n = prompts.length;
    if (!n) { console.log(`${name}: no prompts`); return; }
    const k = Math.max(...prompts.map(p => p.options.length));
    const button = new Array(k).fill(0);
    prompts.forEach(p => { button[p.correct]++; });
    const chance = prompts.reduce((s, p) => s + 1 / p.options.length, 0) / n;
    const pct = (x) => (100 * x / n).toFixed(1) + '%';
    console.log(`${name}: ${n} prompts; per button ${button.map(pct).join(' ')}; best fixed button ${pct(Math.max(...button))} (chance ${(100 * chance).toFixed(1)}%)`);
    for (const [s, f] of Object.entries(strategies)) {
        const hits = prompts.filter(p => { const pick = f(p); return pick === p.correct; }).length;
        console.log(`   strategy ${s}: ${pct(hits)}`);
    }
    return { best: Math.max(...button) / n, chance };
}
