/* Shared harness for the Differential and Integral Calculus property tests.
   Loads the REAL pure code from a page.js — everything above `const quizQuestions`,
   imports stripped — so the tests run exactly what the browser runs. */
import { readFileSync } from 'node:fs';

export const ROOT = process.env.DSAVERSE_ROOT ?? process.cwd();

// The one import the pure code needs, reimplemented from components/math/Tex.jsx.
const TEXNUM = `function texNum(x, digits = 2) {
    if (!Number.isFinite(x)) return x > 0 ? '\\\\infty' : x < 0 ? '-\\\\infty' : '\\\\text{undefined}';
    const r = Math.round(x * 10 ** digits) / 10 ** digits;
    return Object.is(r, -0) ? '0' : String(r);
}`;

export function loadPure(file, names) {
    const src = readFileSync(`${ROOT}/${file}`, 'utf8');
    const end = src.indexOf('const quizQuestions');
    if (end < 0) throw new Error('could not slice ' + file);
    const body = src.slice(0, end)
        .replace(/^"use client";?/m, '')
        .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?[ \t]*$/gm, '')
        .replace(/^import\s+['"][^'"]+['"];?[ \t]*$/gm, '')
        .replace(/^export\s+/gm, '');
    return new Function(`${TEXNUM}\n${body}\nreturn { ${names.join(', ')} };`)();
}

/** Exports of page.js other than the default — must be none. */
export function namedExports(file) {
    const src = readFileSync(`${ROOT}/${file}`, 'utf8');
    return [...src.matchAll(/^export\s+(?!default\b)(\w+\s+\w+)/gm)].map(m => m[1]);
}

export function makeChecker(name) {
    let failures = 0, checks = 0;
    const ok = (cond, msg) => {
        checks++;
        if (!cond) { failures++; if (failures <= 25) console.log(`  FAIL [${name}] ${msg}`); }
    };
    return { ok, report: () => ({ name, checks, failures }) };
}

export const close = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b));

/** Seeded LCG for test inputs (independent of lib/random.js). */
export function rng(seed = 12345) {
    let s = seed >>> 0;
    const next = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296);
    return { next, range: (a, b) => a + (b - a) * next(), int: (a, b) => a + Math.floor(next() * (b - a + 1)) };
}

/** Central finite difference, an independent derivative. */
export const dCentral = (f, x, h = 1e-5) => (f(x + h) - f(x - h)) / (2 * h);
export const d2Central = (f, x, h = 1e-4) => (f(x + h) - 2 * f(x) + f(x - h)) / (h * h);

/** Adaptive Simpson, an independent integrator. */
export function integrate(f, a, b, tol = 1e-10, depth = 50) {
    const simpson = (a, b, fa, fm, fb) => ((b - a) / 6) * (fa + 4 * fm + fb);
    const rec = (a, b, fa, fm, fb, whole, tol, depth) => {
        const m = (a + b) / 2, lm = (a + m) / 2, rm = (m + b) / 2;
        const flm = f(lm), frm = f(rm);
        const left = simpson(a, m, fa, flm, fm), right = simpson(m, b, fm, frm, fb);
        if (depth <= 0 || Math.abs(left + right - whole) <= 15 * tol) return left + right + (left + right - whole) / 15;
        return rec(a, m, fa, flm, fm, left, tol / 2, depth - 1) + rec(m, b, fm, frm, fb, right, tol / 2, depth - 1);
    };
    const fa = f(a), fb = f(b), fm = f((a + b) / 2);
    return rec(a, b, fa, fm, fb, simpson(a, b, fa, fm, fb), tol, depth);
}

/**
 * Predict-prompt audit over a list of { step, next, p } records:
 * shape checks plus best-fixed-button and best-fixed-label rates against chance.
 * A label shared by m options of a prompt earns 1/m when it is picked.
 */
export function auditPrompts(name, records, ok) {
    const n = records.length;
    if (!n) return { n: 0 };
    // Per button and per label: how often it is right, and the chance rate over
    // the same prompts (a prompt with m options contributes 1/m), so 2-option
    // and 4-option prompts can share one audit.
    const button = new Map(), label = new Map();
    const bump = (map, key, right, chance) => {
        const e = map.get(key) ?? { offered: 0, right: 0, chance: 0 };
        e.offered++; e.right += right ? 1 : 0; e.chance += chance;
        map.set(key, e);
    };
    for (const { p, where } of records) {
        ok(Array.isArray(p.options) && p.options.length >= 2, `${where}: fewer than 2 options`);
        ok(new Set(p.options).size === p.options.length, `${where}: duplicate option labels ${JSON.stringify(p.options)}`);
        ok(Number.isInteger(p.correct) && p.correct >= 0 && p.correct < p.options.length, `${where}: correct index ${p.correct} out of range`);
        const text = [p.question, p.because, ...p.options].join(' | ');
        ok(!/undefined|NaN|null/.test(text), `${where}: text has undefined/NaN/null: ${text}`);
        const m = p.options.length;
        p.options.forEach((l, k) => { bump(button, k, k === p.correct, 1 / m); bump(label, l, k === p.correct, 1 / m); });
    }
    // Only buttons/labels offered on at least 3 prompts can be learned as a habit.
    const worst = (map) => {
        let best = { excess: -1, rate: 0, chance: 0, key: '-' };
        for (const [key, e] of map) {
            if (e.offered < 3) continue;
            const rate = e.right / e.offered, chance = e.chance / e.offered;
            if (rate - chance > best.excess) best = { excess: rate - chance, rate, chance, key };
        }
        return best;
    };
    const b = worst(button), l = worst(label);
    const pct = (x) => `${(x * 100).toFixed(1)}%`;
    console.log(`    ${name}: ${n} prompts | best fixed button #${b.key} ${pct(b.rate)} (chance ${pct(b.chance)}) | best fixed label "${l.key}" ${pct(l.rate)} (chance ${pct(l.chance)})`);
    ok(b.excess <= 0.1 + 1e-9, `${name}: best fixed button ${pct(b.rate)} vs chance ${pct(b.chance)}`);
    ok(l.excess <= 0.1 + 1e-9, `${name}: best fixed label "${l.key}" ${pct(l.rate)} vs chance ${pct(l.chance)}`);
    return { n, button: b, label: l };
}

/** Walks a step stream, collecting every prompt and checking every explanation. */
export function walkSteps(name, steps, predictFor, ok, checkPrompt) {
    const records = [];
    for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        ok(typeof s.explanation === 'string' && s.explanation.length > 20, `${name} step ${i}: missing explanation`);
        ok(!/undefined|NaN/.test(s.explanation), `${name} step ${i}: explanation "${s.explanation}"`);
        const p = predictFor(s, steps[i + 1]);
        if (!p) continue;
        const where = `${name} step ${i}`;
        records.push({ step: s, next: steps[i + 1], p, where, index: i });
        if (checkPrompt) checkPrompt(s, steps[i + 1], p, where, i);
    }
    return records;
}
