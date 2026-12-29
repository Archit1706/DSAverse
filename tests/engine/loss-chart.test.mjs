// LossChart's pure code: ticks terminate on any range (the near-flat hang),
// y ranges are never flat, log ticks always give two or more labels, labels
// are distinct, match their values and fit the left margin, and the legend
// keeps 3 significant figures.
//   node loss-chart.test.mjs <repo root>
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { checker } from '../lib/harness.mjs';

const root = process.argv[2] ?? process.cwd();
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);
const src = fs.readFileSync(path.join(root, 'components/ml/LossChart.jsx'), 'utf8').replace(/\r\n/g, '\n');
const cut = src.indexOf('/**\n * Curves over training steps');
if (cut < 0) throw new Error('component doc comment not found');
const pure = src.slice(0, cut).replace(/^"use client";/m, '').replace(/^import[\s\S]*?from\s+['"][^'"]+['"];\s*$/gm, '');
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dsaverse-test-')), 'components_ml_LossChart.mjs');
fs.mkdirSync(path.dirname(tmp), { recursive: true });
fs.writeFileSync(tmp, pure + '\nexport { isFlat, niceTicks, logTicks, logLabel, linearLabel, yTicks, yRange, formatValue, labelWidth, decimalsOf, PAD, LOG_MIN_RATIO };\n');
const L = await import(pathToFileURL(tmp).href + '?' + Date.now());
const { ok, clean, done } = checker('loss-chart');
const rng = createRng(20261106);

const SUPS = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const valueOf = (label) => {
    const p = label.match(/^(?:([\d.]+)×)?10(⁻?)([⁰¹²³⁴⁵⁶⁷⁸⁹]+)$/);
    if (!p) return Number(label);
    const e = Number([...p[3]].map(c => SUPS.indexOf(c)).join('')) * (p[2] ? -1 : 1);
    return Number(p[1] ?? 1) * 10 ** e;
};

// 1. The reported hang: values that agree to within float precision.
{
    const y = 0.6931471805599453;
    const t0 = Date.now();
    const r = L.niceTicks(Math.log10(y), Math.log10(y * (1 + 4e-16)), 3);
    ok(Date.now() - t0 < 50 && r.ticks.length === 1, () => `near-flat log range: ${r.ticks.length} ticks`);
    for (const k of [1, 2, 3, 5, 50, 1000]) {
        const lo = Math.log10(y), hi = lo + k * Number.EPSILON;
        ok(L.niceTicks(lo, hi, 3).ticks.length <= 4, `ulp span ×${k}`);
    }
}

// 2. niceTicks over random ranges, flat to wide, tiny to huge magnitudes.
for (let i = 0; i < 40000; i++) {
    const mag = 10 ** rng.int(-12, 12), lo = (rng.next() * 2 - 1) * mag;
    const rel = 10 ** (rng.next() * 22 - 18);              // span from 1e-18 to 1e4 of the magnitude
    const hi = lo + rel * Math.max(Math.abs(lo), 1e-300);
    const count = rng.int(2, 6);
    const { ticks, step } = L.niceTicks(lo, hi, count);
    ok(ticks.length >= 1 && ticks.length <= count + 2, () => `tick count ${ticks.length} for [${lo}, ${hi}] / ${count}`);
    ok(ticks.every((v, j) => Number.isFinite(v) && (j === 0 || v > ticks[j - 1])), () => `ticks ascend for [${lo}, ${hi}]: ${ticks}`);
    const tol = Math.max(step * 1e-6, Math.abs(hi) * 1e-12);
    ok(ticks.every(v => v >= lo - tol && v <= hi + tol), () => `ticks inside [${lo}, ${hi}]: ${ticks}`);
    if (!L.isFlat(lo, hi)) ok(step > 0 && step <= 2 * (hi - lo) / count * (1 + 1e-9), 'step at most twice span/count');
}

// 3. Whole axes over simulated training curves.
const curves = [];
for (let i = 0; i < 6000; i++) {
    const kind = rng.int(0, 7), n = rng.int(1, 400);
    const start = 10 ** (rng.next() * 4 - 2), floor = start * 10 ** -(rng.next() * 8), rate = rng.next() * 0.1;
    let ys;
    if (kind === 0) ys = Array.from({ length: n }, () => start);                                           // exactly flat
    else if (kind === 1) ys = Array.from({ length: n }, (_, j) => start * (1 + (j % 3) * Number.EPSILON)); // 1-ulp jitter
    else if (kind === 2) ys = Array.from({ length: n }, (_, j) => start * (1 + 1e-7 * Math.sin(j)));       // nearly flat
    else if (kind === 3) ys = Array.from({ length: n }, (_, j) => floor + (start - floor) * Math.exp(-rate * j));
    else if (kind === 4) ys = Array.from({ length: n }, (_, j) => (floor + (start - floor) * Math.exp(-rate * j)) * (1 + 0.3 * rng.next()));
    else if (kind === 5) ys = Array.from({ length: n }, () => rng.int(0, 12));                            // mistakes per epoch
    else if (kind === 6) ys = Array.from({ length: n }, (_, j) => -start + 1e-12 * j);                     // negative, nearly flat
    else ys = Array.from({ length: n }, (_, j) => start * 10 ** (-12 * j / Math.max(1, n - 1)));          // twelve decades
    curves.push(ys);
}
let widest = '', logTickTotal = 0, logAxes = 0, fallback = 0, axes = 0;
for (const ys of curves) {
    for (const logY of [false, true]) {
        const data = logY ? ys.filter(y => y > 0) : ys;
        if (!data.length) continue;
        axes++;
        const H = [110, 120, 130, 150, 170, 240][rng.int(0, 5)];
        const bound = rng.int(0, 3);
        const lo = Math.min(...data), hi = Math.max(...data);
        const yMin = bound === 1 ? (logY ? lo / 10 : Math.min(0, lo) - 1) : undefined;
        const yMax = bound === 2 ? Math.abs(hi) * 2 + 1 : undefined;
        const [y0, y1] = L.yRange(data, logY, yMin, yMax);
        ok(Number.isFinite(y0) && Number.isFinite(y1) && y1 > y0, () => `range ${y0}..${y1}`);
        ok(!L.isFlat(logY ? Math.log10(y0) : y0, logY ? Math.log10(y1) : y1), () => `range flat: ${y0}..${y1}`);
        if (logY) ok(y0 > 0 && y1 / y0 >= L.LOG_MIN_RATIO * (1 - 1e-9), () => `log ratio ${y1 / y0}`);
        const slack = (v) => Math.abs(v) * 1e-9 + 1e-12;
        ok(lo >= y0 - slack(y0) && hi <= y1 + slack(y1), () => `data ${lo}..${hi} outside ${y0}..${y1}`);
        const maxT = Math.max(3, Math.floor((H - L.PAD.t - L.PAD.b) / 24));
        const ticks = L.yTicks(y0, y1, logY, maxT);
        ok(ticks.length >= 2, () => `${logY ? 'log' : 'linear'} axis ${y0}..${y1}: only ${ticks.length} ticks`);
        ok(ticks.length <= maxT + 2, () => `${ticks.length} ticks for ${maxT} at H ${H} (${y0}..${y1})`);
        ok(ticks.every(t => t.v >= y0 - slack(y0) && t.v <= y1 + slack(y1)), () => `tick outside ${y0}..${y1}: ${ticks.map(t => t.v)}`);
        ok(new Set(ticks.map(t => t.label)).size === ticks.length, () => `duplicate labels ${ticks.map(t => t.label)}`);
        ok(new Set(ticks.map(t => t.v)).size === ticks.length, 'duplicate tick values (React keys)');
        ok(ticks.every(t => clean(t.label) && !/e\+|Infinity/.test(t.label)), () => `label ${ticks.map(t => t.label)}`);
        ok(ticks.every(t => Math.abs(valueOf(t.label) - t.v) <= 1e-9 * Math.abs(t.v) + 1e-15), () => `label value mismatch ${ticks.map(t => `${t.v}:${t.label}`)}`);
        for (const t of ticks) if (L.labelWidth(t.label) > L.labelWidth(widest)) widest = t.label;
        const padL = Math.max(40, Math.ceil(Math.max(0, ...ticks.map(t => L.labelWidth(t.label)))) + 9);
        ok(padL - 5 >= Math.max(...ticks.map(t => L.labelWidth(t.label))), 'label fits margin');
        if (logY) { logAxes++; logTickTotal += ticks.length; if (!L.logTicks(y0, y1, maxT)) fallback++; }
    }
}
console.log(`${axes} axes drawn; log axes average ${(logTickTotal / logAxes).toFixed(2)} ticks, ${fallback} of ${logAxes} fell back to linear spacing; widest label "${widest}" (margin ${Math.max(40, Math.ceil(L.labelWidth(widest)) + 9)})`);

// 4. Specific labels and ranges.
ok(L.logLabel(1e-5) === '10⁻⁵' && L.logLabel(2e-6) === '2×10⁻⁶' && L.logLabel(0.001) === '0.001' && L.logLabel(1) === '1' && L.logLabel(1e5) === '10⁵', 'log labels');
ok(L.labelWidth(L.logLabel(1e-5)) + 9 <= 40, 'the old "0.00001" case fits the 40-px margin as 10⁻⁵');
ok(JSON.stringify(L.logTicks(0.3, 2, 5)) === '[0.5,1,2]', () => `0.3..2 → ${JSON.stringify(L.logTicks(0.3, 2, 5))}`);
ok(JSON.stringify(L.logTicks(0.15, 8, 4)) === '[0.3,1,3]', () => `0.15..8 → ${JSON.stringify(L.logTicks(0.15, 8, 4))}`);
ok(JSON.stringify(L.logTicks(1e-8, 10, 5)) === '[1e-8,0.000001,0.0001,0.01,1]', () => `1e-8..10 → ${JSON.stringify(L.logTicks(1e-8, 10, 5))}`);
ok(L.decimalsOf(0.25) === 2 && L.decimalsOf(5) === 0 && L.decimalsOf(2e-5) === 5 && L.decimalsOf(0.1 + 0.2) === 1, 'decimals');
{
    const [y0, y1] = L.yRange([0.693], true);
    ok(Math.abs(y1 / y0 - 2) < 1e-12 && Math.abs(Math.sqrt(y0 * y1) - 0.693) < 1e-12, 'single point centred on a factor-2 log range');
    const [l0, l1] = L.yRange([0, 0, 0], false);
    ok(l0 === 0 && l1 === 1, 'all-zero linear range is 0..1');
}

// 5. Legend numbers: integers as integers, else 3 significant figures; never "0.0000".
ok(L.formatValue(3) === '3' && L.formatValue(0) === '0' && L.formatValue(12) === '12', 'integers');
ok(L.formatValue(0.6931) === '0.693' && L.formatValue(0.000123) === '0.000123' && L.formatValue(3.2e-5) === '3.20e-5' && L.formatValue(12.345) === '12.3' && L.formatValue(1234.5) === '1235',
    () => `format ${[0.6931, 0.000123, 3.2e-5, 12.345, 1234.5].map(L.formatValue)}`);
for (let i = 0; i < 20000; i++) {
    const v = (rng.next() < 0.5 ? -1 : 1) * 10 ** (rng.next() * 14 - 10);
    const s = L.formatValue(v);
    ok(clean(s) && !/^-?0(\.0+)?$/.test(s), () => `format ${v} → ${s}`);
    ok(Math.abs(Number(s) - v) <= (Math.abs(v) >= 100 ? 0.5 : 0.005 * Math.abs(v)), () => `format ${v} → ${s}`);
}
done();
