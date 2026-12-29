// Growth counts against closed forms, and the wording built from them.
import { checker } from '../lib/harness.mjs';
import { GROWTH, SIZES, duration, generateSteps, readable } from '../../lib/visualizers/bigO.js';

const { ok, clean, done } = checker('big-o-notation');
const count = (id, n) => GROWTH.find((g) => g.id === id).count(n);

for (let n = 1; n <= 200; n++) {
    ok(count('constant', n) === 1, `constant ${n}`);
    ok(count('log', n) === Math.floor(Math.log2(n)) + 1, `log ${n}: ${count('log', n)}`);
    ok(count('linear', n) === n, `linear ${n}`);
    ok(count('quadratic', n) === (n * (n - 1)) / 2, `quadratic ${n}`);
    // Merge sort copies every item once per level: n⌈log₂n⌉ - 2^⌈log₂n⌉ + n.
    const k = Math.ceil(Math.log2(n));
    ok(count('linearithmic', n) === (n === 1 ? 0 : n * k - 2 ** k + n), `linearithmic ${n}: ${count('linearithmic', n)}`);
}
for (let n = 0; n <= 20; n++) ok(count('exponential', n) === 2 ** n, `exponential ${n}`);

const steps = generateSteps();
ok(steps.length === SIZES.length, 'one step per size');
steps.forEach((s) => ok(clean(s.explanation), s.explanation));
ok(steps.at(-1).explanation.includes('585 years'), '2^64 ns is 585 years');
ok(readable(4294967296) === '4.3 billion' && readable(999) === '999', 'readable');
ok(duration(1) === '1 ns' && duration(2e9) === '2.0 seconds', 'duration');
done();
