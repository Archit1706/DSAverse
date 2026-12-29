/* Shared harness for the Combinatorics and Probability and Statistics tests.
   Loads the REAL pure code from a page.js — everything above `const quizQuestions`,
   imports stripped — so the tests run exactly what the browser runs. The two
   imports that pure code may use, texNum and createRng, are injected from the
   real sources (components/math/Tex.jsx is JSX, so texNum is re-declared). */
import { readFileSync } from 'node:fs';

export const ROOT = process.env.DSAVERSE_ROOT ?? process.cwd();

const TEXNUM = `function texNum(x, digits = 2) {
    if (!Number.isFinite(x)) return x > 0 ? '\\\\infty' : x < 0 ? '-\\\\infty' : '\\\\text{undefined}';
    const r = Math.round(x * 10 ** digits) / 10 ** digits;
    return Object.is(r, -0) ? '0' : String(r);
}`;
const RANDOM = readFileSync(`${ROOT}/lib/random.js`, 'utf8').replace(/^export\s+/gm, '');

export function pageSource(file) {
    return readFileSync(`${ROOT}/${file}`, 'utf8');
}

export function loadPure(file, names) {
    const src = pageSource(file);
    const end = src.indexOf('const quizQuestions');
    if (end < 0) throw new Error('could not slice ' + file);
    const body = src.slice(0, end)
        .replace(/^"use client";?/m, '')
        .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?[ \t]*$/gm, '')
        .replace(/^import\s+['"][^'"]+['"];?[ \t]*$/gm, '')
        .replace(/^export\s+/gm, '');
    return new Function(`${TEXNUM}\n${RANDOM}\n${body}\nreturn { ${names.join(', ')} };`)();
}

/** The quiz array, evaluated on its own. */
export function loadQuiz(file) {
    const src = pageSource(file);
    const start = src.indexOf('const quizQuestions');
    const open = src.indexOf('[', start);
    let depth = 0, i = open, inStr = null;
    for (; i < src.length; i++) {
        const c = src[i];
        if (inStr) { if (c === '\\') { i++; continue; } if (c === inStr) inStr = null; continue; }
        if (c === "'" || c === '"' || c === '`') { inStr = c; continue; }
        if (c === '[') depth++;
        if (c === ']') { depth--; if (depth === 0) break; }
    }
    return new Function(`return ${src.slice(open, i + 1)};`)();
}

/** Page-shape rules from CLAUDE.md that every page must follow. */
export function checkPageShape(name, file, ok) {
    const src = pageSource(file);
    const named = [...src.matchAll(/^export\s+(?!default\b)(\w+\s+\w+)/gm)].map(m => m[1]);
    ok(named.length === 0, `${name}: page.js has named exports ${named.join(', ')}`);
    ok(/^export default function \w+/m.test(src), `${name}: no default export`);
    ok(src.startsWith('"use client"'), `${name}: missing "use client"`);
    const quiz = loadQuiz(file);
    ok(quiz.length === 3, `${name}: quiz has ${quiz.length} questions`);
    for (const [qi, q] of quiz.entries()) {
        ok(q.options.length === 4 && new Set(q.options).size === 4, `${name}: quiz ${qi} options`);
        ok(Number.isInteger(q.correct) && q.correct >= 0 && q.correct < 4, `${name}: quiz ${qi} correct index`);
        const text = [q.question, q.explanation, ...q.options].join(' ');
        ok(!/\\[a-zA-Z]|\$|\^\{|_\{/.test(text), `${name}: quiz ${qi} uses LaTeX: ${text.slice(0, 80)}`);
        ok(q.explanation.length > 30, `${name}: quiz ${qi} explanation too short`);
    }
    // Quiz answers should not all sit in one slot.
    const slots = new Set(quiz.map(q => q.correct));
    ok(slots.size >= 2, `${name}: every quiz answer is in slot ${[...slots]}`);
    ok(/language="python"/.test(src), `${name}: no Python CodeBlock`);
    ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u.test(src), `${name}: emoji in source`);
    ok(!/Math\.random/.test(src), `${name}: uses Math.random`);
    return quiz;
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

/* ── independent combinatorics, by enumeration ─────────── */

/** Every ordered k-tuple of distinct items from 0..n-1. */
export function enumPermutations(n, k) {
    const out = [];
    const used = new Array(n).fill(false);
    const cur = [];
    const rec = () => {
        if (cur.length === k) { out.push([...cur]); return; }
        for (let i = 0; i < n; i++) {
            if (used[i]) continue;
            used[i] = true; cur.push(i); rec(); cur.pop(); used[i] = false;
        }
    };
    rec();
    return out;
}

/** Every k-subset of 0..n-1, by bitmask. */
export function enumSubsets(n, k) {
    const out = [];
    for (let m = 0; m < 1 << n; m++) {
        const s = [];
        for (let i = 0; i < n; i++) if (m & (1 << i)) s.push(i);
        if (s.length === k) out.push(s);
    }
    return out;
}

/** Every k-tuple from n items with repetition (the product). */
export function enumProduct(sizes) {
    let out = [[]];
    for (const n of sizes) out = out.flatMap(t => Array.from({ length: n }, (_, i) => [...t, i]));
    return out;
}

/** Big-integer binomial via the multiplicative formula, as a check. */
export function binomBig(n, k) {
    if (k < 0 || k > n) return 0n;
    let r = 1n;
    for (let i = 1n; i <= BigInt(k); i++) r = (r * (BigInt(n) - BigInt(k) + i)) / i;
    return r;
}

/**
 * Predict-prompt audit over a list of { p, where } records: shape checks plus
 * best-fixed-button and best-fixed-label rates against chance. Only buttons
 * and labels offered on at least 3 prompts can be learned as a habit.
 */
export function auditPrompts(name, records, ok) {
    const n = records.length;
    if (!n) return { n: 0 };
    const button = new Map(), label = new Map();
    const bump = (map, key, right, chance) => {
        const e = map.get(key) ?? { offered: 0, right: 0, chance: 0 };
        e.offered++; e.right += right ? 1 : 0; e.chance += chance;
        map.set(key, e);
    };
    for (const { p, where } of records) {
        ok(Array.isArray(p.options) && p.options.length === 4, `${where}: ${p.options?.length} options, not 4`);
        ok(new Set(p.options).size === p.options.length, `${where}: duplicate option labels ${JSON.stringify(p.options)}`);
        ok(Number.isInteger(p.correct) && p.correct >= 0 && p.correct < p.options.length, `${where}: correct index ${p.correct} out of range`);
        const text = [p.question, p.because, ...p.options].join(' | ');
        ok(!/undefined|NaN|null|Infinity/.test(text), `${where}: text has undefined/NaN/null: ${text}`);
        ok(typeof p.because === 'string' && p.because.length > 10, `${where}: missing because`);
        const m = p.options.length;
        p.options.forEach((l, k) => { bump(button, k, k === p.correct, 1 / m); bump(label, l, k === p.correct, 1 / m); });
    }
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
        ok(!/undefined|NaN|null|Infinity|\[object/.test(s.explanation), `${name} step ${i}: explanation "${s.explanation}"`);
        ok(!/\\[a-zA-Z]/.test(s.explanation), `${name} step ${i}: LaTeX in explanation`);
        const p = predictFor(s, steps[i + 1]);
        if (!p) continue;
        const where = `${name} step ${i}`;
        records.push({ step: s, next: steps[i + 1], p, where, index: i });
        if (checkPrompt) checkPrompt(s, steps[i + 1], p, where, i);
    }
    return records;
}
