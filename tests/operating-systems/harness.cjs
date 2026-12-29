/**
 * Shared harness for the Operating Systems property tests.
 *
 * Loads a page.js straight from the repo, transpiles its JSX with the repo's
 * own TypeScript package, stubs every import, and exposes the module-level
 * names asked for. Nothing is re-implemented here: the tests run the page's
 * real generateSteps / predictFor.
 *
 *   ROOT defaults to the checkout; pass another with DSAVERSE_ROOT=...
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = process.env.DSAVERSE_ROOT || process.cwd();
const ts = require(path.join(ROOT, 'node_modules', 'typescript'));

const stub = new Proxy(function () {}, {
    get: (_t, k) => (k === '__esModule' ? true : k === Symbol.toPrimitive ? () => '' : stub),
    apply: () => stub,
    construct: () => stub,
});

function loadPage(rel, names) {
    const file = path.join(ROOT, 'app', rel, 'page.js');
    const src = fs.readFileSync(file, 'utf8') + `\nexport const __test = { ${names.join(', ')} };\n`;
    const out = ts.transpileModule(src, {
        fileName: 'page.jsx',
        compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    const m = { exports: {} };
    new Function('require', 'module', 'exports', out.outputText)(() => stub, m, m.exports);
    return m.exports.__test;
}

/* ── assertions ─────────────────────────────────────────── */
let failures = 0;
let assertions = 0;
const failLog = [];
function check(cond, msg, ctx) {
    assertions++;
    if (!cond) {
        failures++;
        if (failLog.length < 25) failLog.push(msg + (ctx ? `\n    ${JSON.stringify(ctx).slice(0, 600)}` : ''));
    }
}

/** No 'undefined' / 'NaN' / '[object' leaking into any string in a value. */
function cleanStrings(value, where) {
    const bad = [];
    const walk = (v, p) => {
        if (typeof v === 'string') {
            if (/undefined|NaN|\[object|Infinity/.test(v)) bad.push(`${p}: ${v.slice(0, 160)}`);
        } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${p}[${i}]`));
        else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${p}.${k}`);
    };
    walk(value, where);
    check(bad.length === 0, `dirty string in ${where}`, bad.slice(0, 3));
}

/** Common checks on a prompt object. */
function checkPrompt(p, where) {
    check(Array.isArray(p.options) && p.options.length >= 2, `${where}: needs >= 2 options`, p);
    check(new Set(p.options).size === p.options.length, `${where}: duplicate option labels`, p.options);
    check(Number.isInteger(p.correct) && p.correct >= 0 && p.correct < p.options.length, `${where}: correct out of range`, p);
    check(typeof p.question === 'string' && p.question.length > 5, `${where}: question missing`, p);
    check(typeof p.because === 'string' && p.because.length > 5, `${where}: because missing`, p);
    cleanStrings(p, where);
}

/* Tracks how often "always click button k" would score, per suite. */
function positionTracker() {
    const hits = {};
    let total = 0;
    let chance = 0;
    return {
        add(p) { total++; chance += 1 / p.options.length; hits[p.correct] = (hits[p.correct] || 0) + 1; },
        /* "always click the first button" score next to what guessing at
           random would score on the same prompts. */
        report() {
            if (!total) return 'no prompts';
            // Best "always click button k" strategy over every k.
            let bestK = 0, best = 0;
            for (const [k, h] of Object.entries(hits)) if (h > best) { best = h; bestK = Number(k); }
            return `always-first scores ${(((hits[0] || 0) / total) * 100).toFixed(1)}%, best fixed button (#${bestK + 1}) ${((best / total) * 100).toFixed(1)}%, vs ${((chance / total) * 100).toFixed(1)}% by chance`;
        },
        firstShare() { return total ? (hits[0] || 0) / total : 0; },
        total: () => total,
    };
}

/* Small seeded RNG so failures reproduce. */
function rng(seed) {
    let s = seed >>> 0 || 1;
    const next = () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
    next.int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
    next.pick = (arr) => arr[Math.floor(next() * arr.length)];
    next.shuffle = (arr) => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    return next;
}

function summary(name, extra = '') {
    const status = failures === 0 ? 'PASS' : 'FAIL';
    console.log(`${status} ${name}: ${assertions} assertions, ${failures} failures${extra ? ' — ' + extra : ''}`);
    for (const f of failLog) console.log('  - ' + f);
    return failures;
}

module.exports = { ROOT, loadPage, check, cleanStrings, checkPrompt, positionTracker, rng, summary };
