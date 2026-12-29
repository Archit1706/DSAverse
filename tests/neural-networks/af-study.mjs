// The Activation Functions misconception study, exactly as the page's DEPTH_STUDY comment describes:
// 200 seeded wave sets; [1, 16, 16, 1] with no activation vs [1, 16, 1] with ReLU, Adam lr 0.02, 1,500 steps.
import { loadPage } from './_slice.mjs';
export async function depthStudy(root, sets = 200) {
    const m = await loadPage(root, 'app/neural-networks/activation-functions/page.js', {
        libs: { 'lib/random.js': ['createRng', 'randomSeed'], 'lib/ml/mlp.js': ['createMLP', 'lossAndGrads', 'createOptimizer', 'forward'], 'lib/ml/datasets.js': ['makeDataset'], 'lib/ml/useTrainer.js': ['useTrainer'] },
        exports: ['curveData', 'trainNet', 'lsLine', 'collapse', 'netAt'],
    });
    const gaps = [], lin = [], relu = [], ratios = [];
    let better = 0, offLine = 0;
    for (let seed = 1; seed <= sets; seed++) {
        const { X, Y } = m.curveData(seed);
        const ls = m.lsLine(X, Y);
        const a = m.trainNet([1, 16, 16, 1], 'linear', X, Y, { seed, steps: 1500 });
        const b = m.trainNet([1, 16, 1], 'relu', X, Y, { seed, steps: 1500 });
        gaps.push(Math.abs(a.mse - ls.mse)); lin.push(a.mse); relu.push(b.mse); ratios.push(a.mse / b.mse);
        if (b.mse < a.mse) better++;
        const c = m.collapse(a.net), g = m.netAt(a.net);
        for (const x of [-1, -0.37, 0.2, 0.9]) offLine = Math.max(offLine, Math.abs(g(x) - (c.a * x + c.b)));
    }
    const sorted = [...ratios].sort((x, y) => x - y);
    const mean = (v) => v.reduce((s, x) => s + x, 0) / v.length;
    return { sets, maxGap: Math.max(...gaps), offLine, linMean: mean(lin), reluMean: mean(relu), reluBetter: better, ratioMedian: (sorted[sets / 2 - 1] + sorted[sets / 2]) / 2 };
}
if (process.argv[1].endsWith('af-study.mjs')) {
    const t0 = performance.now();
    console.log(await depthStudy(process.argv[2], Number(process.argv[3] ?? 200)), ((performance.now() - t0) / 1000).toFixed(1) + ' s');
}
