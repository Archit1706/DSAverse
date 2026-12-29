// The browser's digit CNN against PyTorch, and the drawing preprocessor.
//   node digitcnn.test.mjs <repoRoot>
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const root = process.argv[2];
const C = await import(pathToFileURL(`${root}/lib/ml/digitCnn.js`).href);
let checks = 0, failures = 0, worst = 0;
const ok = (c, m) => { checks++; if (!c) { failures++; if (failures < 20) console.log('FAIL', m); } };
const dir = `${root}/public/models/digit-cnn`;
const buf = readFileSync(`${dir}/weights.bin`);
const model = C.buildDigitCnn(JSON.parse(readFileSync(`${dir}/model.json`, 'utf8')), buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
const samples = C.decodeSamples(JSON.parse(readFileSync(`${dir}/samples.json`, 'utf8')));
const ref = JSON.parse(readFileSync(`${root}/scripts/ml/fixtures/digit-cnn-reference.json`, 'utf8')).references;
ref.forEach((r, i) => {
    const out = C.forward(model, samples[i].pixels);
    r.logits.forEach((x, j) => { const d = Math.abs(out.logits[j] - x); worst = Math.max(worst, d); ok(d < 1e-4, `logit ${i},${j}`); });
    r.conv1Relu.forEach((rowv, y) => rowv.forEach((x, xx) => ok(Math.abs(out.conv1Relu[y * 28 + xx] - x) < 1e-4, `conv1 map ${i} ${y},${xx}`)));
    ok(Math.abs(out.probs.reduce((a, b) => a + b, 0) - 1) < 1e-12, 'probs sum to 1');
});
let right = 0;
for (const s of samples) right += C.forward(model, s.pixels).probs.indexOf(Math.max(...C.forward(model, s.pixels).probs)) === s.label ? 1 : 0;
console.log(`samples classified correctly: ${right}/${samples.length}`);
ok(right >= samples.length - 1, 'samples classified');
// Preprocessing: an MNIST digit blown up 10x, offset in a 280x280 canvas, comes back readable.
let reread = 0;
for (const s of samples) {
    const W = 300, H = 300, big = new Float64Array(W * H);
    for (let y = 0; y < 28; y++) for (let x = 0; x < 28; x++) {
        const v = s.pixels[y * 28 + x];
        for (let dy = 0; dy < 8; dy++) for (let dx = 0; dx < 8; dx++) big[(30 + y * 8 + dy) * W + 50 + x * 8 + dx] = v;
    }
    const img = C.preprocessDrawing(big, W, H);
    const p = C.forward(model, img).probs;
    reread += p.indexOf(Math.max(...p)) === s.label ? 1 : 0;
}
console.log(`upscaled, shifted digits re-read correctly: ${reread}/${samples.length}`);
ok(reread >= samples.length - 2, 'preprocessing keeps digits readable');
ok(C.preprocessDrawing(new Float64Array(100), 10, 10) === null, 'empty drawing gives null');
console.log(`${checks} checks, ${failures} failures; worst logit gap ${worst.toExponential(2)}`);
process.exit(failures ? 1 : 0);
