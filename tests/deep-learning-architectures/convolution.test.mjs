// Convolution page: output sizes against brute-force window counting, every
// convolution against an independent loop with no padded copy, coverage
// against brute force, the tour's steps, and the predict prompts against
// the next step — with button and value strategies against chance.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, href, slicePage, iconsIn, checker, tally } from '../lib/harness.mjs';
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);

const page = 'app/deep-learning-architectures/convolution/page.js';
const P = await slicePage(page, {
    imports: [`import { sortedChoices, rankedChoices, slotOf } from ${href('lib/ml/predictChoices.js')};`],
    icons: iconsIn(page),
    exports: ['generateSteps', 'predictFor', 'formulaFor', 'convolve', 'outSize', 'coverage', 'padded', 'PRESETS', 'PICTURES', 'KERNELS', 'ACTS', 'sgn'],
});
const T = checker('convolution');
const { ok, clean } = T;

// Independent convolution: no padded copy, explicit bounds, positions found by search.
function convByHand(img, ker, s, p) {
    const n = img.length, m = img[0].length;
    const rows = [], cols = [];
    for (let t = -p; t + 3 <= n + p; t += s) rows.push(t);
    for (let t = -p; t + 3 <= m + p; t += s) cols.push(t);
    return rows.map(r => cols.map(c => {
        let sum = 0;
        for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
            const y = r + a, x = c + b;
            if (y >= 0 && y < n && x >= 0 && x < m) sum += img[y][x] * ker[a][b];
        }
        return sum;
    }));
}

// 1. output size formula vs counting windows
for (let n = 1; n <= 14; n++) for (let s = 1; s <= 5; s++) for (let p = 0; p <= 3; p++) {
    let count = 0;
    for (let t = 0; t * s + 3 <= n + 2 * p; t++) count++;
    ok(P.outSize(n, 3, s, p) === count, `outSize ${n} ${s} ${p}: ${P.outSize(n, 3, s, p)} vs ${count}`);
}

// 2. convolve and coverage vs independent code on random inputs
const rng = createRng(77);
for (let trial = 0; trial < 400; trial++) {
    const n = rng.int(3, 9);
    const img = Array.from({ length: n }, () => Array.from({ length: n }, () => rng.int(0, 3)));
    const ker = Array.from({ length: 3 }, () => Array.from({ length: 3 }, () => rng.int(-3, 5)));
    const s = rng.int(1, 4), p = rng.int(0, 2);
    const a = P.convolve(img, ker, s, p), b = convByHand(img, ker, s, p);
    ok(a.length === b.length && a.every((r, i) => r.length === b[i].length && r.every((v, j) => v === b[i][j])), `convolve ${trial}`);
    ok(a.length === P.outSize(n, 3, s, p), 'convolve size = formula');
    const cov = P.coverage(n, n, s, p);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        let hit = false;
        for (let r = -p; r + 3 <= n + p; r += s) for (let c = -p; c + 3 <= n + p; c += s) if (y >= r && y < r + 3 && x >= c && x < c + 3) hit = true;
        ok(cov[y][x] === hit, `coverage ${trial} ${y} ${x}`);
    }
    // an uncovered pixel really cannot change the output
    const hidden = [];
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!cov[y][x]) hidden.push([y, x]);
    if (hidden.length) {
        const [y, x] = hidden[0];
        const img2 = img.map(r => [...r]); img2[y][x] = (img2[y][x] + 2) % 4;
        ok(JSON.stringify(P.convolve(img2, ker, s, p)) === JSON.stringify(a), 'unseen pixel changes nothing');
    }
}
ok(P.coverage(7, 7, 4, 0).flat().some(x => !x), 'stride 4 leaves gaps on 7x7');
ok(P.coverage(7, 7, 1, 0).flat().every(Boolean) && P.coverage(7, 7, 2, 0).flat().every(Boolean), 'strides 1 and 2 cover 7x7');

// 3. the PyTorch values quoted in the In code panel (printed by running it)
ok(JSON.stringify(P.convolve(P.PICTURES.bar, P.KERNELS.vertical.k, 1, 0)[0]) === JSON.stringify([2, 8, 6, -8, -8]), 'In code first row');
ok(P.outSize(7, 3, 2, 1) === 4, 'In code stride 2 padding 1 is 4x4');

// 4. tours: shipped presets plus random pictures and kernels
const shipped = P.PRESETS.length;
const picKeys = Object.keys(P.PICTURES), kerKeys = Object.keys(P.KERNELS);
for (let extra = 0; extra < 400; extra++) {
    const key = `rand${extra}`;
    P.PICTURES[key] = Array.from({ length: 7 }, () => Array.from({ length: 7 }, () => rng.int(0, 3)));
    let kk = rng.pick(kerKeys);
    if (rng.chance(0.5)) { P.KERNELS[key] = { name: 'Random', k: Array.from({ length: 3 }, () => Array.from({ length: 3 }, () => rng.int(-2, 3))) }; kk = key; }
    P.PRESETS.push({ label: key, picture: rng.chance(0.3) ? rng.pick(picKeys) : key, kernel: kk });
}
const shippedTally = tally(), allTally = tally();
for (let pi = 0; pi < P.PRESETS.length; pi++) {
    const steps = P.generateSteps(pi);
    const pre = P.PRESETS[pi];
    const img = P.PICTURES[pre.picture], ker = P.KERNELS[pre.kernel].k;
    const truth = convByHand(img, ker, 1, 0);
    ok(steps.every((s, n) => n === 0 || s.act >= steps[n - 1].act), `act order ${pi}`);
    ok(new Set(steps.map(s => s.act)).size === P.ACTS.length, `all acts ${pi}`);
    let filled = 0;
    for (const s of steps) {
        ok(clean(s.explanation), `explanation ${pi}: ${s.explanation}`);
        const tex = P.formulaFor(s);
        ok(clean(tex) && tex.length > 10, `tex ${pi}: ${tex}`);
        const t = s.kind === 'stride' ? convByHand(img, ker, 2, 0) : s.kind === 'padding' ? convByHand(img, ker, 1, 1) : truth;
        ok(s.out.length === t.length && s.out.every((r, i) => r.every((v, j) => v === null || v === t[i][j])), `partial map matches ${pi} ${s.kind}`);
        if (['sum', 'slide'].includes(s.kind)) {
            const now = s.out.flat().filter(v => v !== null).length;
            ok(now === filled + 1, `one new cell per window ${pi}`);
            filled = now;
            const [i, j] = s.pos;
            ok(s.out[i][j] === truth[i][j], 'cell at window');
            ok(s.explanation.includes(`= ${P.sgn(truth[i][j])}`), `explanation quotes the sum ${pi}: ${s.explanation}`);
            ok(tex.endsWith(`= ${truth[i][j]}`), `tex ends with value ${tex}`);
        }
        if (['map', 'shared'].includes(s.kind)) ok(s.out.flat().every(v => v !== null), 'full map');
    }
    ok(steps.filter(s => s.kind === 'slide').length === 7, `seven slide steps ${pi}`);

    for (let n = 0; n < steps.length - 1; n++) {
        const s = steps[n], nx = steps[n + 1];
        const pr = P.predictFor(s, nx);
        if (nx.kind !== 'slide') { ok(pr === null, 'no prompt off slides'); continue; }
        ok(pr !== null, 'prompt on slide');
        const [i, j] = nx.pos;
        const v = truth[i][j];
        ok(pr.options.length === 4 && new Set(pr.options).size === 4, `options ${pr.options}`);
        ok(pr.options[pr.correct] === P.sgn(v), `correct ${pr.options} ${pr.correct} vs ${v}`);
        const nums = pr.options.map(o => Number(o.replace('−', '-')));
        ok(nums.every((x, k) => k === 0 || x > nums[k - 1]), 'ascending');
        ok([pr.question, pr.because, ...pr.options].every(clean), 'clean prompt');
        ok(nx.explanation.includes(`= ${P.sgn(v)}`), 'revealed step shows the answer');
        const prev = s.terms ? s.terms.reduce((a, t) => a + t.x * t.w, 0) : null;
        const mags = nums.map(Math.abs);
        const nearest = (target) => { const d = nums.map(x => Math.abs(x - target)); return d.indexOf(Math.min(...d)); };
        const picks = {
            nearestPrevious: prev === null ? -1 : nearest(prev),
            smallestMagnitude: mags.indexOf(Math.min(...mags)),
            largestMagnitude: mags.indexOf(Math.max(...mags)),
            closestToMean: nearest(nums.reduce((x, y) => x + y, 0) / 4),
        };
        allTally.add(pr.correct, picks);
        if (pi < shipped) shippedTally.add(pr.correct, picks);
    }
}
const a = allTally.report('all inputs');
const sh = shippedTally.report('shipped presets');
ok(sh.best < 36 && Object.values(sh.strategies).every(v => v < 36), 'shipped presets within about ten points');
ok(a.best < 35, 'best fixed button within ten points of chance');
for (const [k, v] of Object.entries(a.strategies)) ok(v < 35, `strategy ${k} ${v.toFixed(1)}%`);
T.done(`${P.PRESETS.length} tours`);
