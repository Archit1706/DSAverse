// A CNN Reads a Digit: parameter counts against the loaded weights, shapes
// against the forward pass, the worked conv1 unit against its own products,
// the drawing path (an MNIST digit painted at 10× and re-prepared), the
// noise and inversion measurements, and the predict prompts.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, href, slicePage, iconsIn, checker, tally, loadDigitCnnFromDisk } from '../lib/harness.mjs';

const { model, samples, D } = await loadDigitCnnFromDisk();
const page = 'app/deep-learning-architectures/a-cnn-reads-a-digit/page.js';
const P = await slicePage(page, {
    imports: [
        `import { rankedChoices, slotOf } from ${href('lib/ml/predictChoices.js')};`,
        `import { forward, preprocessDrawing } from ${href('lib/ml/digitCnn.js')};`,
        `import { createRng } from ${href('lib/random.js')};`,
    ],
    icons: iconsIn(page),
    exports: ['generateSteps', 'predictFor', 'formulaFor', 'PRESETS', 'ACTS', 'LAYERS', 'TOTAL_PARAMS', 'readDigit', 'workedUnit', 'noiseReport', 'accuracy', 'conv2Kernel'],
});
const T = checker('a-cnn-reads-a-digit');
const { ok, close, clean } = T;
const argmax = (a) => { let k = 0; for (let i = 1; i < a.length; i++) if (a[i] > a[k]) k = i; return k; };

// 1. parameter counts: the loaded tensors are the ground truth
const t = model.tensors;
const size = (n) => t[n].data.length;
const truthParams = [size('conv1.weight') + size('conv1.bias'), 0, size('conv2.weight') + size('conv2.bias'), 0, size('fc1.weight') + size('fc1.bias'), size('fc2.weight') + size('fc2.bias')];
P.LAYERS.forEach((l, L) => ok(l.params === truthParams[L], `params ${l.id}: ${l.params} vs ${truthParams[L]}`));
ok(P.TOTAL_PARAMS === 26698 && Object.values(t).reduce((a, x) => a + x.data.length, 0) === 26698, 'total 26,698');

// 2. shapes against the forward pass
const run = D.forward(model, samples[0].pixels);
const lens = [run.conv1.length, run.pool1.length, run.conv2.length, run.pool2.length, run.fc1.length, run.logits.length];
P.LAYERS.forEach((l, L) => ok(l.shape.reduce((a, b) => a * b, 1) === lens[L], `shape ${l.id}`));

// 3. worked unit: the shown products plus bias give the value, and it is the global max of conv1
for (const s of samples) {
    const r = D.forward(model, s.pixels);
    const u = P.workedUnit(model, r);
    ok(close(u.terms.reduce((a, x) => a + x.w * x.x, 0) + u.b, u.value, 1e-9), 'worked unit sums');
    ok(u.value === Math.max(...r.conv1), 'worked unit is the strongest response');
    ok(r.conv1[(u.c * 28 + u.y) * 28 + u.x] === u.value, 'worked unit position');
}
// conv2 kernel slices match the tensor
{
    const k = P.conv2Kernel(model, 5);
    ok(k.length === 8 && k.every((sl, c) => sl.every((row, a) => row.every((w, d) => w === t['conv2.weight'].data[((5 * 8 + c) * 3 + a) * 3 + d]))), 'conv2 kernel slices');
}

// 4. the drawing path: an MNIST digit painted at 10× and re-prepared still reads the same
{
    let same = 0, correct = 0;
    for (const s of samples) {
        const g = new Float64Array(280 * 280);
        for (let y = 0; y < 280; y++) for (let x = 0; x < 280; x++) g[y * 280 + x] = s.pixels[Math.floor(y / 10) * 28 + Math.floor(x / 10)];
        const px = D.preprocessDrawing(g, 280, 280);
        ok(px && px.length === 784 && px.every(v => v >= 0 && v <= 1), 'prepared drawing is a 28×28 image');
        const a = argmax(D.forward(model, s.pixels).probs), b = argmax(D.forward(model, px).probs);
        if (a === b) same++;
        if (b === s.label) correct++;
    }
    console.log(`drawing path: ${same}/40 same prediction after painting at 10× and re-preparing; ${correct}/40 correct`);
    ok(same >= 36, 'drawing path mostly preserves predictions');
}

// 5. misconception and break measurements
{
    const n = P.noiseReport(model);
    console.log(`noise: answers ${n.mode} for ${n.modeCount}/${n.n}, mean top probability ${n.conf.toFixed(3)}, ${n.above}/${n.n} above 0.9`);
    ok(n.conf > 0.9 && n.above >= 40, 'noise gets confident answers');
    const plain = P.accuracy(model, samples), inv = P.accuracy(model, samples, true);
    console.log(`accuracy on the 40: ${plain} plain, ${inv} inverted`);
    ok(plain === 39 && inv < 10, 'inversion breaks it');
}

// 6. tours and prompts
const shipped = P.PRESETS.length;
for (let si = 0; si < samples.length; si++) P.PRESETS.push({ label: `s${si}`, sample: si });
const allT = tally(), shipT = tally(), numAll = tally(), numShip = tally(), shapeAll = tally(), shapeShip = tally();
let roundCredit = 0, roundN = 0;
for (let pi = 0; pi < P.PRESETS.length; pi++) {
    const steps = P.generateSteps(model, samples, pi);
    const label = samples[P.PRESETS[pi].sample].label;
    if (pi < shipped) ok(argmax(D.forward(model, samples[P.PRESETS[pi].sample].pixels).probs) === label, `shipped preset ${pi} is read correctly`);
    ok(steps.every((s, n) => n === 0 || s.act >= steps[n - 1].act) && new Set(steps.map(s => s.act)).size === P.ACTS.length, 'acts');
    let prev = null;
    for (let n = 0; n < steps.length; n++) {
        const s = steps[n];
        ok(clean(s.explanation), () => `explanation ${pi} ${s.kind}: ${s.explanation}`);
        const tex = P.formulaFor(s);
        ok(clean(tex) && tex.length > 3, `tex ${s.kind}`);
        if (n + 1 >= steps.length) continue;
        const nx = steps[n + 1];
        const pr = P.predictFor(s, nx);
        if (nx.layer === undefined) { ok(pr === null, 'no prompt'); continue; }
        ok(pr && pr.options.length === 4 && new Set(pr.options).size === 4, () => `options ${pr?.options}`);
        ok([pr.question, pr.because, ...pr.options].every(clean), 'clean prompt');
        const L = nx.layer;
        if (truthParams[L]) {
            const want = truthParams[L].toLocaleString('en-US');
            ok(pr.options[pr.correct] === want, `param answer ${pr.options} vs ${want}`);
            ok(nx.explanation.includes(want), `revealed step shows ${want}: ${nx.explanation}`);
            const nums = pr.options.map(o => Number(o.replace(/,/g, '')));
            ok(nums.every((x, k) => k === 0 || x > nums[k - 1]), 'ascending');
            const nearest = (target) => { const d = nums.map(x => Math.abs(Math.log(x) - Math.log(target))); return d.indexOf(Math.min(...d)); };
            const picks = { nearestPrevious: prev === null ? -1 : nearest(prev), smallest: 0, largest: 3, closestToMean: nearest(nums.reduce((a, b) => a + b, 0) / 4), };
            const rounds = nums.filter(x => x % 10 === 0).length;
            roundN++; roundCredit += nums[pr.correct] % 10 === 0 ? 1 / rounds : 0;
            numAll.add(pr.correct, picks); if (pi < shipped) numShip.add(pr.correct, picks);
            allT.add(pr.correct); if (pi < shipped) shipT.add(pr.correct);
            prev = truthParams[L];
        } else {
            const want = `[${lens[L] === 1568 ? '8, 14, 14' : '16, 7, 7'}]`;
            ok(pr.options[pr.correct] === want, `shape answer ${pr.options} vs ${want}`);
            ok(nx.explanation.includes(want), 'revealed step shows the shape');
            const sizes = pr.options.map(o => o.slice(1, -1).split(', ').map(Number).reduce((a, b) => a * b, 1));
            ok(sizes.every((x, k) => k === 0 || x > sizes[k - 1]), 'shapes ordered by size');
            const rank = [...sizes].sort((a, b) => a - b);
            const picks = { smallest: sizes.indexOf(rank[0]), largest: sizes.indexOf(rank[3]), secondSmallest: sizes.indexOf(rank[1]), thirdSmallest: sizes.indexOf(rank[2]), sameChannels: pr.options.findIndex(o => o.startsWith(`[${L === 1 ? 8 : 16},`) && !o.endsWith(L === 1 ? '28]' : '14]')) };
            shapeAll.add(pr.correct, picks); if (pi < shipped) shapeShip.add(pr.correct, picks);
            allT.add(pr.correct); if (pi < shipped) shipT.add(pr.correct);
        }
    }
}
const a = allT.report('all prompts, every digit');
const sh = shipT.report('all prompts, shipped');
const na = numAll.report('count prompts, every digit');
const ns = numShip.report('count prompts, shipped');
console.log(`  "pick a round number at random": ${(100 * roundCredit / roundN).toFixed(1)}%`);
const sa = shapeAll.report('shape prompts, every digit');
const ss = shapeShip.report('shape prompts, shipped');
ok(a.best < 35 && sh.best < 36, 'buttons within about ten points');
for (const r of [na, sa]) for (const [k, v] of Object.entries(r.strategies)) ok(v < 35, `strategy ${k} ${v.toFixed(1)}%`);
for (const r of [ns, ss]) for (const [k, v] of Object.entries(r.strategies)) ok(v < 38, `shipped strategy ${k} ${v.toFixed(1)}%`);
ok(roundCredit / roundN < 0.35, 'round-number strategy within ten points');
T.done(`${P.PRESETS.length} tours`);
