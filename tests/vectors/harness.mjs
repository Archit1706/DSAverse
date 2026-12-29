/* Shared harness for the Vectors and Linear Algebra property tests.

   loadPure() slices the REAL pure code out of a page.js — everything above
   `const quizQuestions`, with imports stripped — and evaluates it, so the tests
   run exactly what the browser runs. Pages keep their maths, presets, steps and
   predictFor above the quiz for this reason.

   Set DSAVERSE_ROOT to point at a different checkout. */
import { readFileSync } from 'node:fs';

export const ROOT = process.env.DSAVERSE_ROOT ?? process.cwd();

// The one import the pure code needs, reimplemented from components/math/Tex.jsx.
const TEXNUM = `function texNum(x, digits = 2) {
    if (!Number.isFinite(x)) return x > 0 ? '\\\\infty' : x < 0 ? '-\\\\infty' : '\\\\text{undefined}';
    const r = Math.round(x * 10 ** digits) / 10 ** digits;
    return Object.is(r, -0) ? '0' : String(r);
}`;

/* createRng from lib/random.js, copied so the tests can replay seeded runs. */
const RNG = readFileSync(`${ROOT}/lib/random.js`, 'utf8').replace(/^export\s+/gm, '');

/* The shared palette, read from Plane2D.jsx, for pure code that names colours. */
const PALETTE = (() => {
    const src = readFileSync(`${ROOT}/components/math/Plane2D.jsx`, 'utf8');
    const m = /export const MATH_COLORS = (\{[\s\S]*?\});/.exec(src);
    if (!m) throw new Error('MATH_COLORS not found in Plane2D.jsx');
    return `const MATH_COLORS = ${m[1]};`;
})();

export function loadPure(file, names) {
    const src = readFileSync(`${ROOT}/${file}`, 'utf8');
    const end = src.indexOf('const quizQuestions');
    if (end < 0) throw new Error('could not slice ' + file);
    const body = src.slice(0, end)
        .replace(/^"use client";?/m, '')
        .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?[ \t]*$/gm, '')
        .replace(/^import\s+['"][^'"]+['"];?[ \t]*$/gm, '')
        .replace(/^export\s+/gm, '');
    return new Function(`${TEXNUM}\n${RNG}\n${PALETTE}\n${body}\nreturn { ${names.join(', ')} };`)();
}

/** Source of a page, for checks on the parts below the quiz (exports, quiz shape). */
export const source = (file) => readFileSync(`${ROOT}/${file}`, 'utf8');

export function makeChecker(name) {
    let failures = 0, checks = 0;
    const ok = (cond, msg) => {
        checks++;
        if (!cond) { failures++; if (failures <= 25) console.log(`  FAIL [${name}] ${msg}`); }
    };
    return { ok, get failures() { return failures; }, get checks() { return checks; } };
}

export const close = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b));
export const closeVec = (u, v, eps = 1e-9) => u.length === v.length && u.every((x, i) => close(x, v[i], eps));

/** A deterministic uniform generator in [lo, hi), independent of the pages' own RNG. */
export function lcg(seed = 12345) {
    let s = seed >>> 0;
    const next = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296);
    return {
        next,
        range: (lo, hi) => lo + (hi - lo) * next(),
        quarter: (lo, hi) => Math.round((lo + (hi - lo) * next()) * 4) / 4,
        int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    };
}

/** Text that reaches the learner must never show a broken value. */
export const cleanText = (s) => typeof s === 'string' && !/undefined|NaN|\bnull\b(?! space)|Infinity|\[object/.test(s);

/* ── predict-prompt analysis ─────────────────────────────
   Checks the shape of every prompt and measures the two leaks the Learning
   Features rules care about:
     best fixed button — always clicking button k (a random guess when there
                         are fewer than k + 1 buttons);
     best fixed label  — always clicking the option labelled L when it is
                         offered, a random guess when it is not.
   Both are compared with chance, the mean of 1 / (number of options). */
export function checkPrompts(C, label, prompts) {
    const n = prompts.length;
    if (n === 0) return { n: 0 };
    for (const { p, where } of prompts) {
        C.ok(Array.isArray(p.options) && p.options.length >= 2, `${label} ${where}: needs at least two options`);
        C.ok(new Set(p.options).size === p.options.length, `${label} ${where}: duplicate option labels ${JSON.stringify(p.options)}`);
        C.ok(Number.isInteger(p.correct) && p.correct >= 0 && p.correct < p.options.length, `${label} ${where}: correct index ${p.correct}`);
        C.ok(cleanText(p.question) && cleanText(p.because ?? '') && p.options.every(cleanText), `${label} ${where}: broken text ${JSON.stringify(p)}`);
    }
    const chance = prompts.reduce((s, { p }) => s + 1 / p.options.length, 0) / n;
    const maxButtons = Math.max(...prompts.map(({ p }) => p.options.length));
    let bestButton = 0;
    for (let k = 0; k < maxButtons; k++) {
        const score = prompts.reduce((s, { p }) => s + (k < p.options.length ? (p.correct === k ? 1 : 0) : 1 / p.options.length), 0) / n;
        bestButton = Math.max(bestButton, score);
    }
    const labels = new Set(prompts.flatMap(({ p }) => p.options));
    let bestLabel = 0, bestLabelName = '';
    for (const L of labels) {
        const score = prompts.reduce((s, { p }) => {
            const at = p.options.indexOf(L);
            if (at < 0) return s + 1 / p.options.length;
            return s + (at === p.correct ? 1 : 0);
        }, 0) / n;
        if (score > bestLabel) { bestLabel = score; bestLabelName = L; }
    }
    return { n, chance, bestButton, bestLabel, bestLabelName };
}

export const pct = (x) => `${(x * 100).toFixed(1)}%`;

export function reportPrompts(C, label, stats, { tolerance = 0.1 } = {}) {
    if (!stats.n) { console.log(`  ${label}: no prompts`); return; }
    console.log(`  ${label}: ${stats.n} prompts, chance ${pct(stats.chance)}, best fixed button ${pct(stats.bestButton)}, best fixed label ${pct(stats.bestLabel)} ("${stats.bestLabelName}")`);
    C.ok(stats.bestButton <= stats.chance + tolerance + 1e-9, `${label}: best fixed button ${pct(stats.bestButton)} vs chance ${pct(stats.chance)}`);
    C.ok(stats.bestLabel <= stats.chance + tolerance + 1e-9, `${label}: best fixed label ${pct(stats.bestLabel)} ("${stats.bestLabelName}") vs chance ${pct(stats.chance)}`);
}

/** Every step's explanation must be clean, and the page must export only its default. */
export function checkSteps(C, label, steps) {
    steps.forEach((s, i) => C.ok(cleanText(s.explanation) && s.explanation.length > 20, `${label} step ${i}: explanation ${JSON.stringify(s.explanation)}`));
}

export function checkSource(C, label, file) {
    const src = source(file);
    const exports = src.match(/^export\s+.*$/gm) ?? [];
    C.ok(exports.length === 1 && /^export default function/.test(exports[0]), `${label}: page.js must export only its default (${exports.join(' | ')})`);
    const quiz = src.slice(src.indexOf('const quizQuestions'));
    const q = new Function(`${quiz.slice(0, quiz.indexOf('];') + 2)}; return quizQuestions;`)();
    C.ok(q.length === 3, `${label}: quiz has ${q.length} questions`);
    for (const [i, item] of q.entries()) {
        C.ok(item.options.length === 4 && new Set(item.options).size === 4, `${label}: quiz ${i} options`);
        C.ok(Number.isInteger(item.correct) && item.correct >= 0 && item.correct < 4, `${label}: quiz ${i} correct`);
        C.ok(!/\\[a-z]+/.test(item.question + item.options.join() + item.explanation), `${label}: quiz ${i} contains LaTeX`);
    }
    C.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(src), `${label}: emoji in source`);
    C.ok(/language="python"/.test(src) && /import numpy as np/.test(src), `${label}: needs a numpy CodeBlock`);
}
