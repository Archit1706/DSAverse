// Shared harness for the Machine Learning and Neural Networks page suites.
// Slices the pure code out of a page.js (everything above `const quizQuestions`,
// "use client" and imports stripped), injects lib imports by file URL, stubs
// the Lucide icons the slice references, and imports the result.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';

process.removeAllListeners('warning');
process.on('warning', (w) => { if (w.code !== 'MODULE_TYPELESS_PACKAGE_JSON' && !String(w.message).includes('MODULE_TYPELESS')) console.warn(w.message); });

/**
 * loadPage(root, 'app/machine-learning/foo/page.js', {
 *   libs: { 'lib/ml/mlp.js': ['createMLP', 'lossAndGrads'], 'lib/random.js': ['createRng'] },
 *   exports: ['generateSteps', 'predictFor'],
 * })
 */
export async function loadPage(root, rel, { libs = {}, exports = [] } = {}) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    const cut = src.indexOf('const quizQuestions');
    if (cut < 0) throw new Error(`${rel}: no "const quizQuestions" marker`);
    let pure = src.slice(0, cut)
        .replace(/^"use client";/m, '')
        .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];\s*$/gm, '');
    // Icons: every capitalised identifier imported from lucide-react.
    const lucide = src.match(/import\s*\{([^}]*)\}\s*from\s*['"]lucide-react['"]/);
    const icons = lucide ? lucide[1].split(',').map(s => s.trim()).filter(Boolean) : [];
    const used = icons.filter(i => new RegExp('(^|[^A-Za-z0-9_])' + i + '([^A-Za-z0-9_]|$)').test(pure));
    const head = Object.entries(libs).map(([file, names]) =>
        `import { ${names.join(', ')} } from ${JSON.stringify(pathToFileURL(path.join(root, file)).href)};`);
    const mod = [
        ...head,
        used.length ? `const ${used.map(i => `${i} = null`).join(', ')};` : '',
        pure,
        `export { ${exports.join(', ')} };`,
    ].join('\n');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsaverse-test-'));
    fs.mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, rel.replace(/[\/]/g, '__') + '.mjs');
    fs.writeFileSync(tmp, mod);
    return import(pathToFileURL(tmp).href + '?' + Date.now());
}

export function counter(name) {
    let checks = 0, fails = 0;
    const ok = (c, msg) => { checks++; if (!c) { fails++; if (fails <= 25) console.log('FAIL', typeof msg === 'function' ? msg() : msg); } };
    const done = (extra = '') => {
        console.log(`${name}: ${checks} checks, ${fails} failures${extra ? '; ' + extra : ''}`);
        process.exitCode = fails ? 1 : 0;
        return { checks, fails };
    };
    return { ok, done, get checks() { return checks; }, get fails() { return fails; } };
}

/** No undefined / NaN / Infinity leaking into user-facing text. */
export const clean = (s) => typeof s === 'string' && !/undefined|NaN|Infinity|\[object/.test(s);

/** Prompt-balance report: best fixed button against chance, plus named strategies. */
export function balance(prompts, strategies = {}) {
    const n = prompts.length;
    if (!n) return 'no prompts';
    const byButton = {};
    const byLabel = {};
    for (const p of prompts) {
        byButton[p.correct] = (byButton[p.correct] ?? 0) + 1;
        const lab = p.options[p.correct];
        byLabel[lab] = (byLabel[lab] ?? 0) + 1;
    }
    const opts = Math.round(prompts.reduce((s, p) => s + p.options.length, 0) / n);
    const chance = 100 / opts;
    const best = Math.max(...Object.values(byButton)) / n * 100;
    const bestLabel = Math.max(...Object.values(byLabel)) / n * 100;
    const strat = Object.entries(strategies).map(([k, pick]) => {
        const hits = prompts.filter(p => pick(p) === p.correct).length;
        return `${k} ${(100 * hits / n).toFixed(1)}%`;
    });
    return { n, chance, best, bestLabel, text: `${n} prompts; best fixed button ${best.toFixed(1)}%, best fixed label ${bestLabel.toFixed(1)}% (chance ${chance.toFixed(1)}%)${strat.length ? '; ' + strat.join(', ') : ''}` };
}
