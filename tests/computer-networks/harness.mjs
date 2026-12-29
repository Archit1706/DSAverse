/**
 * Shared loader for the Computer Networks property tests.
 *
 * It does not re-implement or copy anything out of the pages. It transpiles the
 * REAL page.js with the repo's own TypeScript (JSX -> createElement, ESM ->
 * CommonJS), stubs every import, appends one line that hands back the named
 * module-level bindings, and evaluates it. So a test exercises exactly the
 * generateSteps / predictFor the browser runs.
 *
 * Usage: const { generateSteps, predictFor } = loadPage('dns-resolution', ['generateSteps', 'predictFor']);
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

export const ROOT = process.env.DSAVERSE_ROOT ?? process.cwd();
const requireFromRepo = createRequire(path.join(ROOT, 'package.json'));
const ts = requireFromRepo('typescript');

/* Anything imported resolves to a callable, property-transparent proxy: icons,
   Link, CodeBlock and the PredictStep hooks are never rendered by a test. */
const stub = new Proxy(function stubFn() { return null; }, {
    get: (_t, key) => (key === '__esModule' ? true : key === 'default' ? stub : stub),
    apply: () => null,
});

export function loadPage(slug, names) {
    const file = path.join(ROOT, 'app', 'computer-networks', slug, 'page.js');
    const src = readFileSync(file, 'utf8') + `\n;module.exports.__test = { ${names.join(', ')} };\n`;
    const out = ts.transpileModule(src, {
        compilerOptions: {
            jsx: ts.JsxEmit.React,
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2020,
            esModuleInterop: true,
        },
        fileName: 'page.jsx',
    }).outputText;
    const mod = { exports: {} };
    new Function('require', 'module', 'exports', 'React', out)(() => stub, mod, mod.exports, stub);
    const got = mod.exports.__test;
    for (const n of names) if (got[n] === undefined) throw new Error(`${slug}: ${n} is undefined`);
    return got;
}

/* ── tiny assertion kit ─────────────────────────────────────────────────── */
export function makeSuite(name) {
    const s = { name, runs: 0, prompts: 0, asserts: 0, failures: [] };
    s.ok = (cond, msg) => {
        s.asserts++;
        if (!cond && s.failures.length < 25) s.failures.push(msg);
        else if (!cond) s.failures.push('…');
        return cond;
    };
    const js = (v) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? `${x}n` : x));
    s.eq = (a, b, msg) => s.ok(js(a) === js(b), `${msg}: got ${js(a)}, want ${js(b)}`);
    return s;
}

/** Every string anywhere in a value must be free of "undefined" / "NaN". */
export function cleanStrings(value, where, s) {
    const walk = (v, p) => {
        if (typeof v === 'string') s.ok(!/undefined|NaN|\[object Object\]/.test(v), `${where}${p}: dirty string "${v.slice(0, 120)}"`);
        else if (typeof v === 'number') s.ok(!Number.isNaN(v), `${where}${p}: NaN number`);
        else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${p}[${i}]`));
        else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${p}.${k}`);
    };
    walk(value, '');
}

/** Shape checks every prompt must pass, whatever the page. */
export function checkPromptShape(p, where, s) {
    s.prompts++;
    s.ok(typeof p.question === 'string' && p.question.length > 10, `${where}: question missing`);
    s.ok(Array.isArray(p.options) && p.options.length >= 2, `${where}: needs >= 2 options`);
    s.ok(Number.isInteger(p.correct) && p.correct >= 0 && p.correct < p.options.length, `${where}: correct ${p.correct} out of range`);
    s.ok(new Set(p.options).size === p.options.length, `${where}: duplicate option labels ${JSON.stringify(p.options)}`);
    s.ok(typeof p.because === 'string' && p.because.length > 10, `${where}: because missing`);
    cleanStrings(p, where, s);
}

/** Seeded PRNG so a failure can be replayed. */
export function rng(seed) {
    let a = seed >>> 0;
    const next = () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    next.int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
    next.pick = (arr) => arr[Math.floor(next() * arr.length)];
    return next;
}

export function report(suites) {
    let bad = 0;
    for (const s of suites) {
        const status = s.failures.length ? 'FAIL' : 'ok  ';
        console.log(`${status} ${s.name.padEnd(28)} runs=${s.runs} prompts=${s.prompts} assertions=${s.asserts}`);
        for (const f of s.failures) console.log('       - ' + f);
        bad += s.failures.length;
    }
    return bad;
}

/* Labels that differ only in live values (port numbers, addresses, TLDs)
   name the same strategy, e.g. "Forward it only out port 2" / "... port 3". */
const labelKey = (s) => s
    .replace(/\d+\.\d+\.\d+\.\d+/g, 'IP')
    .replace(/example\.(com|org)/g, 'example.*')
    .replace(/\.(com|org)\b/g, '.*')
    .replace(/\d+/g, '#');

/**
 * How well a learner who never thinks would score:
 *  - best fixed position: always click button k;
 *  - best fixed label:    always click the button that says X.
 * Both against chance (the mean of 1/options over the same prompts).
 */
export function buttonTracker() {
    const pos = {}, lab = {};
    let total = 0, chance = 0;
    const best = (m) => Object.entries(m).reduce((a, [k, v]) => (v > a[1] ? [k, v] : a), ['', 0]);
    return {
        add(p) {
            total++;
            chance += 1 / p.options.length;
            pos[p.correct] = (pos[p.correct] ?? 0) + 1;
            // "Always click the button labelled X" picks at random among the m
            // options that share that label, so it earns 1/m here.
            const keys = p.options.map(labelKey);
            const k = keys[p.correct];
            lab[k] = (lab[k] ?? 0) + 1 / keys.filter(x => x === k).length;
        },
        stats() {
            const [bp, bpN] = best(pos), [bl, blN] = best(lab);
            return { total, chance: total ? chance / total : 0, bestPos: Number(bp), bestPosRate: total ? bpN / total : 0, bestLabel: bl, bestLabelRate: total ? blN / total : 0 };
        },
        report() {
            const s = this.stats();
            if (!s.total) return 'no prompts';
            const pct = (x) => `${(x * 100).toFixed(1)}%`;
            return `${s.total} prompts — best fixed button (#${s.bestPos + 1}) ${pct(s.bestPosRate)}, best fixed label "${s.bestLabel}" ${pct(s.bestLabelRate)}, vs ${pct(s.chance)} by chance`;
        },
        /** Both strategies within `points` percentage points of chance. */
        within(points) {
            const s = this.stats();
            return s.bestPosRate - s.chance <= points / 100 && s.bestLabelRate - s.chance <= points / 100;
        },
    };
}

/** Answer-position histogram: a prompt whose correct index never moves leaks. */
export function positionSpread(positions) {
    const counts = {};
    for (const p of positions) counts[p] = (counts[p] ?? 0) + 1;
    return counts;
}
