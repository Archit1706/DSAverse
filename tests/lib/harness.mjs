// Shared harness for the Deep Learning Architectures and Transformers page
// suites: slices the pure code out of a page.js (everything above
// `const quizQuestions`, imports stripped), injects real imports and stubs
// the Lucide icons the slice references, and imports the result.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';

export const root = process.argv[2] ?? process.cwd();
export const href = (p) => JSON.stringify(pathToFileURL(path.join(root, p)).href);

export async function slicePage(page, { imports = [], icons = [], exports, extra = '' }) {
    const src = fs.readFileSync(path.join(root, page), 'utf8');
    const cut = src.indexOf('const quizQuestions');
    if (cut < 0) throw new Error(`${page}: no quizQuestions`);
    const pure = src.slice(0, cut)
        .replace(/^"use client";/m, '')
        .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];\s*$/gm, '');
    const mod = [
        ...imports,
        icons.length ? `const ${icons.map(i => `${i} = null`).join(', ')};` : '',
        pure,
        extra,
        `export { ${exports.join(', ')} };`,
    ].join('\n');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsaverse-test-'));
    fs.mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, page.replace(/[\\/]/g, '_').replace(/\.js$/, '.mjs'));
    fs.writeFileSync(tmp, mod);
    return import(pathToFileURL(tmp).href + '?' + Date.now());
}

/** Every Lucide-looking identifier used in an ACTS array, so the slice can stub them. */
export function iconsIn(page) {
    const src = fs.readFileSync(path.join(root, page), 'utf8');
    const head = src.slice(0, src.indexOf('const quizQuestions'));
    const names = new Set();
    for (const m of head.matchAll(/icon:\s*([A-Z][A-Za-z0-9]*)/g)) names.add(m[1]);
    return [...names];
}

export function checker(name) {
    let checks = 0, fails = 0;
    const ok = (c, msg) => { checks++; if (!c) { fails++; if (fails <= 25) console.log('FAIL', typeof msg === 'function' ? msg() : msg); } };
    const close = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * (1 + Math.abs(b));
    const clean = (s) => typeof s === 'string' && !/undefined|NaN|\[object|null(?![a-z])/.test(s);
    const done = (extraLine = '') => {
        console.log(`${name}: ${checks} checks, ${fails} failures${extraLine ? '; ' + extraLine : ''}`);
        process.exit(fails ? 1 : 0);
    };
    return { ok, close, clean, done, get checks() { return checks; }, get fails() { return fails; } };
}

/** Tally of prompt answers for strategy reporting. */
export function tally(nOptions = 4) {
    const button = Array(nOptions).fill(0);
    const strategies = {};
    let total = 0;
    return {
        add(correct, strategyPicks = {}) {
            total++;
            button[correct]++;
            for (const [k, pick] of Object.entries(strategyPicks)) {
                strategies[k] = (strategies[k] ?? 0) + (pick === correct ? 1 : 0);
            }
        },
        report(label, chance = 100 / nOptions) {
            const r = (n) => (total ? (100 * n / total).toFixed(1) + '%' : 'n/a');
            const best = Math.max(...button);
            console.log(`${label}: ${total} prompts; per button ${button.map(r).join(' ')}; best fixed button ${r(best)} (chance ${chance.toFixed(0)}%)`);
            const s = Object.entries(strategies).map(([k, v]) => `${k} ${r(v)}`).join(', ');
            if (s) console.log(`  strategies: ${s}`);
            return { total, best: total ? 100 * best / total : 0, strategies: Object.fromEntries(Object.entries(strategies).map(([k, v]) => [k, total ? 100 * v / total : 0])) };
        },
        get total() { return total; },
    };
}

/** Load the tiny GPT from public/models without fetch. */
export async function loadTinyGptFromDisk() {
    const G = await import(pathToFileURL(path.join(root, 'lib/ml/tinyGpt.js')).href);
    const dir = path.join(root, 'public/models/tiny-gpt');
    const buf = fs.readFileSync(path.join(dir, 'weights.bin'));
    return G.buildTinyGpt(JSON.parse(fs.readFileSync(path.join(dir, 'model.json'), 'utf8')),
        buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), JSON.parse(fs.readFileSync(path.join(dir, 'tokenizer.json'), 'utf8')));
}

export async function loadDigitCnnFromDisk() {
    const D = await import(pathToFileURL(path.join(root, 'lib/ml/digitCnn.js')).href);
    const dir = path.join(root, 'public/models/digit-cnn');
    const buf = fs.readFileSync(path.join(dir, 'weights.bin'));
    const model = D.buildDigitCnn(JSON.parse(fs.readFileSync(path.join(dir, 'model.json'), 'utf8')), buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    const samples = D.decodeSamples(JSON.parse(fs.readFileSync(path.join(dir, 'samples.json'), 'utf8')));
    return { model, samples, D };
}
