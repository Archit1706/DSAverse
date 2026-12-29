// Pooling and Feature Maps: the page's forward pass against the library's,
// receptive fields against symbolic dependency sets and against perturbing
// the real network, every pooled value against an independent max / mean,
// and the predict prompts against the next step — with button and value
// strategies against chance, over every digit and channel.
import { href, slicePage, iconsIn, checker, tally, loadDigitCnnFromDisk } from '../lib/harness.mjs';

const { model, samples, D } = await loadDigitCnnFromDisk();
const page = 'app/deep-learning-architectures/pooling-and-feature-maps/page.js';
const P = await slicePage(page, {
    imports: [
        `import { rankedChoices, slotOf } from ${href('lib/ml/predictChoices.js')};`,
        `import { forward, conv2d, maxPool2 } from ${href('lib/ml/digitCnn.js')};`,
    ],
    icons: iconsIn(page),
    exports: ['generateSteps', 'predictFor', 'formulaFor', 'PRESETS', 'ACTS', 'forwardWith', 'fieldOf', 'rfTable', 'rfChain', 'chooseCrop', 'shiftImage', 'relChange', 'shiftStats', 'POSITIONS'],
});
const T = checker('pooling-and-feature-maps');
const { ok, close, clean } = T;
const argmax = (a) => { let k = 0; for (let i = 1; i < a.length; i++) if (a[i] > a[k]) k = i; return k; };
const r1 = (v) => Math.round(v * 10) / 10 + 0;
const trim = (v) => String(Math.round(v * 1000) / 1000 + 0);

// 1. forwardWith(…, 2) is the trained network exactly
for (const s of samples) {
    const a = D.forward(model, s.pixels), b = P.forwardWith(model, s.pixels, 2);
    ok(a.pool1.every((v, i) => v === b.pool1[i]) && a.pool2.every((v, i) => v === b.pool2[i]), 'forwardWith(2) maps = forward');
    ok(a.probs.every((p, i) => close(p, b.probs[i], 1e-12)), 'forwardWith(2) probs = forward');
}
// bigger windows: pool1 is blockwise constant and equals the block max
for (const win of [4, 7, 14]) {
    const s = samples[7];
    const a = D.forward(model, s.pixels), b = P.forwardWith(model, s.pixels, win);
    const f = win / 2;
    for (let c = 0; c < 8; c++) for (let y = 0; y < 14; y++) for (let x = 0; x < 14; x++) {
        let m = -Infinity;
        const by = Math.floor(y / f) * win, bx = Math.floor(x / f) * win;
        for (let dy = 0; dy < win; dy++) for (let dx = 0; dx < win; dx++) m = Math.max(m, a.conv1Relu[(c * 28 + by + dy) * 28 + bx + dx]);
        ok(b.pool1[(c * 14 + y) * 14 + x] === m, `stretched pool1 win ${win}`);
    }
}

// 2. receptive fields: symbolic dependency sets (index sets pushed through each layer)
const deps = (layer, i) => {
    // returns the set of input indices along one axis that unit i of `layer` depends on
    let set = new Set([i]);
    const spec = [[3, 1, 1, 28], [2, 2, 0, 28], [3, 1, 1, 14], [2, 2, 0, 14]];
    for (let l = layer; l >= 0; l--) {
        const [k, s, p, below] = spec[l];
        const next = new Set();
        for (const u of set) for (let t = 0; t < k; t++) { const v = u * s - p + t; if (v >= 0 && v < below) next.add(v); }
        set = next;
    }
    return set;
};
const sizes = [28, 14, 14, 7];
for (let L = 0; L < 4; L++) {
    for (let i = 0; i < sizes[L]; i++) {
        const [lo, hi] = P.fieldOf(L, i);
        const set = deps(L, i);
        const want = [...Array(hi - lo + 1).keys()].map(t => t + lo).filter(v => v >= 0 && v < 28);
        ok(set.size === want.length && want.every(v => set.has(v)), `fieldOf ${L} ${i}`);
    }
}
const table = P.rfTable();
ok(table.map(r => r.rf).join() === '3,4,8,10' && table.map(r => r.jump).join() === '1,2,2,4', 'rf table 3,4,8,10 / jumps 1,2,2,4');
for (let I = 1; I <= 5; I++) {
    const chain = P.rfChain(I, I);
    chain.forEach((b, L) => {
        ok(b.r1 - b.r0 + 1 === table[L].rf && b.r0 >= 0 && b.r1 <= 27, `chain unit ${I} layer ${L} has width ${table[L].rf} inside the image`);
        if (L) ok(b.r0 <= chain[L - 1].r0 && b.r1 >= chain[L - 1].r1, 'chain is nested');
    });
}
// perturbing the real network: a pixel outside a pool2 unit's field never changes it
{
    const s = samples[13];
    const base = D.forward(model, s.pixels);
    let inside = 0, changedInside = 0;
    for (let trial = 0; trial < 120; trial++) {
        const y = (trial * 7) % 28, x = (trial * 11 + 3) % 28;
        const px = Float64Array.from(s.pixels); px[y * 28 + x] = 1 - px[y * 28 + x];
        const r = D.forward(model, px);
        for (let I = 0; I < 7; I++) for (let J = 0; J < 7; J++) {
            const [r0, r1_] = P.fieldOf(3, I), [c0, c1] = P.fieldOf(3, J);
            const inField = y >= r0 && y <= r1_ && x >= c0 && x <= c1;
            for (let c = 0; c < 16; c++) {
                const k = (c * 7 + I) * 7 + J;
                if (!inField) ok(r.pool2[k] === base.pool2[k], 'outside field: unchanged');
                else { inside++; if (r.pool2[k] !== base.pool2[k]) changedInside++; }
            }
        }
    }
    console.log(`perturbation: ${changedInside} of ${inside} in-field pool2 values changed (out-of-field: never)`);
    ok(changedInside > 0, 'some in-field values change');
}

// 3. shifting
{
    const px = samples[3].pixels;
    ok(P.relChange(D.forward(model, px).pool2, D.forward(model, P.shiftImage(px, 0)).pool2) === 0, 'shift 0 changes nothing');
    const sh = P.shiftImage(px, 2);
    for (let y = 0; y < 28; y++) for (let x = 0; x < 28; x++) ok(sh[y * 28 + x] === (x >= 2 ? px[y * 28 + x - 2] : 0), 'shiftImage');
    const stats = P.shiftStats(model, samples);
    stats.forEach(r => console.log(`shift ${r.d}: conv1 ${(100 * r.conv1).toFixed(1)}%  pool1 ${(100 * r.pool1).toFixed(1)}%  pool2 ${(100 * r.pool2).toFixed(1)}%  same ${r.same}/${r.n}`));
    ok(stats.every(r => r.pool2 < r.conv1), 'pool2 changes less than conv1 on average');
}

// 4. tours over shipped presets plus every digit × channel
const shipped = P.PRESETS.length;
for (let si = 0; si < samples.length; si++) for (let c = 0; c < 8; c++) P.PRESETS.push({ label: `s${si}c${c}`, sample: si, channel: c });
const maxAll = tally(), maxShip = tally(), numAll = tally(), numShip = tally(), avgAll = tally(), rfAll = tally();
for (let pi = 0; pi < P.PRESETS.length; pi++) {
    const pre = P.PRESETS[pi];
    const steps = P.generateSteps(model, samples, pi);
    const run = D.forward(model, samples[pre.sample].pixels);
    const map = (y, x) => run.conv1Relu[(pre.channel * 28 + y) * 28 + x];
    const crop = steps[0].crop;
    ok(crop.r % 2 === 0 && crop.c % 2 === 0 && crop.r <= 24 && crop.c <= 24, 'crop aligned and inside');
    ok(steps.every((s, n) => n === 0 || s.act >= steps[n - 1].act) && new Set(steps.map(s => s.act)).size === P.ACTS.length, 'acts in order, all present');
    let prevAnswer = null;
    for (let n = 0; n < steps.length; n++) {
        const s = steps[n];
        if (pi < shipped || pi % 17 === 0) {
            ok(clean(s.explanation), () => `explanation ${pi} ${n}: ${s.explanation}`);
            ok(clean(P.formulaFor(s)) && P.formulaFor(s).length > 3, `formula ${pi} ${s.kind}`);
        }
        if (s.kind === 'max' || s.kind === 'avg') {
            const k = s.window.k, wr = crop.r + 2 * (k >> 1), wc = crop.c + 2 * (k & 1);
            const vals = [[0, 0], [0, 1], [1, 0], [1, 1]].map(([a, b]) => r1(map(wr + a, wc + b)));
            const want = s.kind === 'max' ? Math.max(...vals) : vals.reduce((a, b) => a + b, 0) / 4;
            ok(close(s.out[k], want, 1e-12), `${s.kind} value ${pi} ${k}`);
            if (s.kind === 'max') ok(r1(run.pool1[(pre.channel * 196) + (crop.r / 2 + (k >> 1)) * 14 + crop.c / 2 + (k & 1)]) === want, 'max equals the network pool1, rounded');
        }
        if (s.kind === 'maxDone') ok(s.real.every((v, k) => r1(v) === s.out[k]), 'maxDone real = shown');
        if (n + 1 >= steps.length) continue;
        const nx = steps[n + 1];
        const pr = P.predictFor(s, nx);
        if (!['max', 'avg', 'rf'].includes(nx.kind)) { ok(pr === null, 'no prompt off pooling/rf steps'); continue; }
        if (nx.kind === 'max' && !nx.window.unique) { ok(pr === null, 'no prompt on a tie'); continue; }
        ok(pr && pr.options.length === 4 && new Set(pr.options).size === 4, () => `four distinct options ${pr?.options}`);
        if (pi < shipped || pi % 7 === 0) ok([pr.question, pr.because, ...pr.options].every(clean), 'clean prompt');
        if (nx.kind === 'max') {
            const k = nx.window.k, wr = crop.r + 2 * (k >> 1), wc = crop.c + 2 * (k & 1);
            const vals = [[0, 0], [0, 1], [1, 0], [1, 1]].map(([a, b]) => r1(map(wr + a, wc + b)));
            const truth = vals.indexOf(Math.max(...vals));
            ok(pr.correct === truth && pr.options[truth] === P.POSITIONS[truth], 'max prompt answer = brightest cell');
            ok(nx.explanation.includes(P.POSITIONS[truth].toLowerCase()), 'revealed step names the cell');
            maxAll.add(pr.correct); if (pi < shipped) maxShip.add(pr.correct);
            continue;
        }
        let truth;
        if (nx.kind === 'avg') {
            const k = nx.window.k, wr = crop.r + 2 * (k >> 1), wc = crop.c + 2 * (k & 1);
            truth = [[0, 0], [0, 1], [1, 0], [1, 1]].reduce((a, [y, x]) => a + r1(map(wr + y, wc + x)), 0) / 4;
            ok(pr.options[pr.correct] === trim(truth), () => `avg answer ${pr.options} ${pr.correct} vs ${truth}`);
            ok(nx.explanation.includes(`= ${trim(truth)}.`), 'revealed avg step shows the answer');
        } else {
            const [lo, hi] = P.fieldOf(nx.layer, nx.unitAt[0]);
            truth = hi - lo + 1;
            ok(pr.options[pr.correct] === String(truth), `rf answer ${pr.options} vs ${truth}`);
            ok(nx.explanation.includes(`${truth} × ${truth}`), 'revealed rf step shows the answer');
        }
        const nums = pr.options.map(Number);
        ok(nums.every((x, k) => k === 0 || x > nums[k - 1]), 'ascending');
        const nearest = (target) => { const d = nums.map(x => Math.abs(x - target)); return d.indexOf(Math.min(...d)); };
        const picks = {
            nearestPrevious: prevAnswer === null ? -1 : nearest(prevAnswer),
            smallest: 0,
            largest: 3,
            closestToMean: nearest(nums.reduce((a, b) => a + b, 0) / 4),
        };
        numAll.add(pr.correct, picks); if (pi < shipped) numShip.add(pr.correct, picks);
        (nx.kind === 'avg' ? avgAll : rfAll).add(pr.correct, picks);
        prevAnswer = truth;
    }
}
const mA = maxAll.report('max-pool position, all digits × channels');
const mS = maxShip.report('max-pool position, shipped');
const nA = numAll.report('numeric prompts, all');
avgAll.report('  of which average pool');
rfAll.report('  of which receptive field');
const nS = numShip.report('numeric prompts, shipped');
ok(mA.best < 35, 'max position: best fixed button within ten points (all)');
ok(mS.best < 36, 'max position: best fixed button within about ten points (shipped)');
ok(nA.best < 35 && Object.values(nA.strategies).every(v => v < 35), 'numeric: within ten points (all)');
ok(nS.best < 36 && Object.values(nS.strategies).every(v => v < 36), 'numeric: within about ten points (shipped)');
T.done(`${P.PRESETS.length} tours`);
