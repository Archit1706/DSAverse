// Query, Key and Value: the lookup against an independent float computation,
// the tour's winners against |q||k|cos θ, prompt balance, and claims.
import { slicePage, iconsIn, checker, tally } from '../lib/harness.mjs';

const PAGE = 'app/transformers/query-key-and-value/page.js';
const P = await slicePage(PAGE, {
    icons: iconsIn(PAGE),
    exports: ['lookup', 'pullOf', 'generateSteps', 'predictFor', 'formulaFor', 'measureNearest', 'QUERIES', 'KEYS', 'VALUES', 'KN', 'nearestByAngle', 'why', 'project', 'W', 'X_TOKEN', 'STEPS'],
});
const { ok, close, clean, done } = checker('query-key-and-value');

// independent lookup: polar form for the scores, plain softmax
const indep = (q, keys, values) => {
    const lq = Math.hypot(...q), aq = Math.atan2(q[1], q[0]);
    const s = keys.map(k => lq * Math.hypot(...k) * Math.cos(Math.atan2(k[1], k[0]) - aq));
    const e = s.map(Math.exp), Z = e.reduce((a, b) => a + b, 0);
    const w = e.map(x => x / Z);
    return { s, w, out: [0, 1].map(d => w.reduce((a, x, j) => a + x * values[j][d], 0)) };
};

// 1. the lookup on random queries and keys
let rs = 7;
const rnd = () => { rs = (rs * 1103515245 + 12345) % 2147483648; return rs / 2147483648 * 6 - 3; };
for (let t = 0; t < 3000; t++) {
    const q = [rnd(), rnd()], keys = Array.from({ length: 4 }, () => [rnd(), rnd()]);
    const a = P.lookup(q, keys), b = indep(q, keys, P.VALUES);
    ok(a.scores.every((x, j) => close(x, b.s[j], 1e-9)), 'scores');
    ok(a.weights.every((x, j) => close(x, b.w[j], 1e-9)), 'weights');
    ok(close(a.out[0], b.out[0], 1e-9) && close(a.out[1], b.out[1], 1e-9), 'out');
    ok(close(a.weights.reduce((x, y) => x + y, 0), 1, 1e-12) && a.weights.every(w => w > 0), 'simplex');
    // scaling the query never changes the winner and sharpens the top weight
    const c = 1 + Math.abs(rnd());
    const a2 = P.lookup([q[0] * c, q[1] * c], keys);
    const top = a.scores.indexOf(Math.max(...a.scores));
    ok(a2.scores.indexOf(Math.max(...a2.scores)) === top, 'winner stable under scale');
    ok(a2.weights[top] >= a.weights[top] - 1e-12, 'sharper');
    // pull = |∂out/∂s_j| by finite differences on score j
    const pull = P.pullOf(a, P.VALUES), h = 1e-6;
    for (let j = 0; j < 4; j++) {
        const sp = a.scores.slice(); sp[j] += h;
        const e = sp.map(Math.exp), Z = e.reduce((x, y) => x + y, 0);
        const o = [0, 1].map(d => e.reduce((acc, x, i) => acc + x / Z * P.VALUES[i][d], 0));
        ok(Math.abs(Math.hypot((o[0] - a.out[0]) / h, (o[1] - a.out[1]) / h) - pull[j]) < 1e-4, 'pull');
    }
}

// 2. the tour
const steps = P.generateSteps();
ok(steps.length === P.STEPS.length, 'STEPS');
const T = tally(4);
const wins = [], agrees = [];
steps.forEach((s, i) => {
    ok(clean(s.explanation), () => `explanation ${i}: ${s.explanation}`);
    const f = P.formulaFor(s);
    if (f) ok(clean(f) && !f.includes('−'), () => `formula ${i}: ${f}`);
    const pr = P.predictFor(s, steps[i + 1]);
    if (!pr) return;
    const q = s.q, b = indep(q, P.KEYS, P.VALUES);
    const win = b.s.indexOf(Math.max(...b.s));
    ok(pr.correct === win, 'winner');
    ok(steps[i + 1].r.scores.indexOf(Math.max(...steps[i + 1].r.scores)) === win, 'next step agrees');
    const sorted = [...b.s].sort((x, y) => y - x);
    ok(sorted[0] - sorted[1] >= 0.25, () => `clear winner ${sorted[0] - sorted[1]}`);
    ok(close(Math.hypot(...q), 2, 0.01), 'query length 2');
    ok(new Set(pr.options).size === 4 && clean(pr.because) && clean(pr.question), 'prompt text');
    const angles = P.KEYS.map(k => Math.abs(Math.atan2(k[0] * q[1] - k[1] * q[0], k[0] * q[0] + k[1] * q[1])));
    const nearAngle = angles.indexOf(Math.min(...angles));
    const dist = P.KEYS.map(k => Math.hypot(k[0] - q[0], k[1] - q[1]));
    const lens = P.KEYS.map(k => Math.hypot(...k));
    T.add(pr.correct, {
        'nearest in angle': nearAngle,
        'nearest tip': dist.indexOf(Math.min(...dist)),
        'longest key': lens.indexOf(Math.max(...lens)),
        'longest key within 45°': (() => { let bj = nearAngle; P.KEYS.forEach((_, j) => { if (angles[j] < Math.PI / 4 && lens[j] > lens[bj]) bj = j; }); return bj; })(),
    });
    wins.push(win); agrees.push(win === nearAngle);
});
const rep = T.report('which key wins');
console.log('winners', wins.join(' '), 'agree with angle', agrees.map(Number).join(''));
ok(T.total === 8, 'eight prompts');
ok(rep.best <= 25.01, 'each key wins twice');
ok(rep.strategies['nearest in angle'] <= 50.01, 'angle heuristic at most half');
ok(rep.strategies['nearest tip'] <= 50.01 && rep.strategies['longest key'] <= 35, 'other heuristics');
for (let k = 1; k < agrees.length; k++) ok(!(agrees[k] === agrees[k - 1] && agrees[k] === agrees[k - 2]), 'no three in a row agree/disagree');

// 3. length act and projections
const lengthSteps = steps.filter(s => s.act === 6);
ok(lengthSteps.length === 3, 'three length steps');
const tops = lengthSteps.map(s => Math.max(...s.r.weights));
ok(tops[0] < tops[1] && tops[1] < tops[2] && tops[2] > 0.95 && tops[0] < 0.45, () => `length tops ${tops}`);
const lengthWinners = new Set(lengthSteps.map(s => s.r.scores.indexOf(Math.max(...s.r.scores))));
ok(lengthWinners.size === 1, 'winner unchanged by length');
ok(lengthSteps.every(s => Math.max(Math.abs(s.q[0]), Math.abs(s.q[1])) <= s.range - 0.4), 'fits the plane');
const proj = steps.find(s => s.kind === 'project');
const mm = (x, M) => [x[0] * M[0][0] + x[1] * M[1][0], x[0] * M[0][1] + x[1] * M[1][1]];
ok(['q', 'k', 'v'].every(n => { const v = mm(P.X_TOKEN, P.W[n]); const got = proj[`${n}x`]; return close(v[0], got[0]) && close(v[1], got[1]); }), 'projections');

// 4. misconception numbers against a finer sweep
const m = P.measureNearest();
let differ = 0;
const N = 36000;
for (let a = 0; a < N; a++) {
    const t = 2 * Math.PI * a / N, q = [2 * Math.cos(t), 2 * Math.sin(t)];
    const b = indep(q, P.KEYS, P.VALUES);
    const angles = P.KEYS.map(k => Math.abs(Math.atan2(k[0] * q[1] - k[1] * q[0], k[0] * q[0] + k[1] * q[1])));
    if (b.s.indexOf(Math.max(...b.s)) !== angles.indexOf(Math.min(...angles))) differ++;
}
console.log(`misconception: differ ${(100 * m.differ).toFixed(1)}% (fine sweep ${(100 * differ / N).toFixed(1)}%), mean top ${(100 * m.top).toFixed(1)}%`);
ok(Math.abs(m.differ - differ / N) < 0.01, 'sweep resolution');
ok(m.differ > 0.1, 'misconception has teeth');
done();
