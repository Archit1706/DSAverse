/**
 * Loads a real DSAverse page module for testing.
 *
 * The page is transpiled with the repo's own TypeScript (JSX -> createElement,
 * ESM -> CJS) and evaluated with every import stubbed, then the module-level
 * names asked for are handed back. Nothing is re-implemented here: the tests
 * exercise exactly the generateSteps / predictFor that ship.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

export const ROOT = process.env.DSAVERSE_ROOT ?? process.cwd();
const req = createRequire(path.join(ROOT, 'package.json'));
const ts = req('typescript');

const stub = new Proxy(function () { return null; }, {
    get: (_t, key) => (key === '__esModule' ? true : stub),
    apply: () => null,
});

export function loadPage(rel, names) {
    const src = readFileSync(path.join(ROOT, rel), 'utf8');
    const out = ts.transpileModule(src, {
        compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText;
    const tail = `\nmodule.exports.__t = {${names.map(n => `${JSON.stringify(n)}: typeof ${n} !== 'undefined' ? ${n} : undefined`).join(',')}};`;
    const mod = { exports: {} };
    new Function('module', 'exports', 'require', out + tail)(mod, mod.exports, () => stub);
    const got = mod.exports.__t;
    for (const n of names) if (got[n] === undefined) throw new Error(`${rel}: ${n} not found at module scope`);
    return got;
}

/* ── small shared helpers ── */
export function rng(seed) {
    let s = seed >>> 0;
    return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
export const randInt = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));

export function makeChecker(suite) {
    const st = { suite, assertions: 0, failures: [], prompts: 0, runs: 0 };
    st.ok = (cond, msg) => { st.assertions++; if (!cond && st.failures.length < 50) st.failures.push(msg); };
    st.eq = (a, b, msg) => st.ok(JSON.stringify(a) === JSON.stringify(b), `${msg}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
    st.report = () => {
        console.log(`${suite}: ${st.runs} runs, ${st.prompts} prompts, ${st.assertions} assertions, ${st.failures.length} failures`);
        st.failures.slice(0, 15).forEach(f => console.log('  FAIL ' + f));
        return st.failures.length;
    };
    return st;
}

/* Every string anywhere in a step stream must be free of undefined/NaN. */
export function scanStrings(value, onBad, where = '') {
    if (typeof value === 'string') {
        if (/undefined|NaN|\[object Object\]/.test(value)) onBad(`${where}: ${value}`);
    } else if (Array.isArray(value)) value.forEach((v, i) => scanStrings(v, onBad, `${where}[${i}]`));
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) scanStrings(v, onBad, `${where}.${k}`);
}

/* Common checks on a predict prompt object. */
export function checkPrompt(c, p, where) {
    c.prompts++;
    c.ok(typeof p.question === 'string' && p.question.length > 0, `${where}: empty question`);
    c.ok(Array.isArray(p.options) && p.options.length >= 2, `${where}: fewer than 2 options`);
    c.ok(new Set(p.options).size === p.options.length, `${where}: duplicate option labels ${JSON.stringify(p.options)}`);
    c.ok(Number.isInteger(p.correct) && p.correct >= 0 && p.correct < p.options.length, `${where}: correct out of range`);
    scanStrings(p, (m) => c.ok(false, `${where}: bad string ${m}`), 'prompt');
}
