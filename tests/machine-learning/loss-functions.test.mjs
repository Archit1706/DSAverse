// Loss Functions page suite. Ground truth is independent of the page:
// least squares from covariance / variance; least absolute deviations by an
// exact profile search (for each slope the best intercept is a median, and
// the profiled loss is convex in the slope); Huber checked by its estimating
// equations Σψ(r)·x = Σψ(r) = 0 with ψ = clamp(r, −δ, δ).
import { loadPage, counter, clean, balance } from './_slice.mjs';
const root = process.argv[2];
const m = await loadPage(root, 'app/machine-learning/loss-functions/page.js', {
    libs: { 'lib/random.js': ['createRng', 'randomSeed'] },
    exports: ['makeData', 'generateSteps', 'predictFor', 'formulaFor', 'outlierStudy', 'fitAll', 'fitSquared', 'fitAbsolute', 'fitHuber',
        'meanLoss', 'shareOf', 'median', 'ACTS', 'N', 'Y_LIMIT', 'OUTLIER_AT', 'COST_OPTIONS', 'SLOPE_OPTIONS', 'DELTA', 'CE_PROBS'],
});
const t = counter('loss-functions');
const close = (a, b, tol) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
const oneDecimal = (v) => Number.isFinite(v) && Math.abs(Math.round(v * 10) - v * 10) < 1e-9;
const res = (P, l) => P.map(([x, y]) => l.w * x + l.b - y);
const mae = (P, l) => res(P, l).reduce((s, r) => s + Math.abs(r), 0) / P.length;
const mse = (P, l) => res(P, l).reduce((s, r) => s + r * r, 0) / P.length;
const hub = (r, d) => (Math.abs(r) <= d ? 0.5 * r * r : d * (Math.abs(r) - 0.5 * d));
const huberLoss = (P, l, d) => res(P, l).reduce((s, r) => s + hub(r, d), 0) / P.length;
function ownOls(P) {
    const n = P.length, mx = P.reduce((s, p) => s + p[0], 0) / n, my = P.reduce((s, p) => s + p[1], 0) / n;
    let sxy = 0, sxx = 0;
    for (const [x, y] of P) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; }
    const w = sxy / sxx;
    return { w, b: my - w * mx };
}
function ownMedian(v) { const a = [...v].sort((p, q) => p - q); const k = a.length >> 1; return a.length % 2 ? a[k] : (a[k - 1] + a[k]) / 2; }
function ownLad(P) {
    const prof = (w) => { const b = ownMedian(P.map(([x, y]) => y - w * x)); return { w, b, loss: mae(P, { w, b }) }; };
    let lo = -20, hi = 20;
    for (let i = 0; i < 300; i++) {
        const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3;
        if (prof(a).loss <= prof(b).loss) hi = b; else lo = a;
    }
    return prof((lo + hi) / 2);
}
function huberEquations(P, l, d) {
    let gw = 0, gb = 0;
    for (const [x, y] of P) { const r = l.w * x + l.b - y; const psi = Math.max(-d, Math.min(d, r)); gw += psi * x; gb += psi; }
    return { gw: gw / P.length, gb: gb / P.length };
}

const prompts = { cost: [], lift: [] };
const SEEDS = 400;
let lowTotal = 0, highTotal = 0;
for (let seed = 1; seed <= SEEDS; seed++) {
    const P = m.makeData(seed);
    t.ok(P.length === m.N, 'N points');
    P.forEach(([x, y], i) => {
        t.ok(oneDecimal(x) && oneDecimal(y) && Math.abs(y) <= m.Y_LIMIT + 1e-9, `seed ${seed}: point ${x},${y}`);
        if (i) t.ok(P[i - 1][0] <= x, 'sorted');
    });

    // the three fits against independent solutions
    const fits = m.fitAll(P);
    const ols = ownOls(P), lad = ownLad(P);
    t.ok(close(fits.mse.w, ols.w, 1e-9) && close(fits.mse.b, ols.b, 1e-9), `seed ${seed}: OLS`);
    t.ok(mae(P, fits.mae) <= lad.loss + 1e-9, `seed ${seed}: LAD page ${mae(P, fits.mae)} vs search ${lad.loss}`);
    t.ok(lad.loss <= mae(P, fits.mae) + 1e-7, `seed ${seed}: search reaches the page's LAD loss`);
    const [ti, tj] = fits.mae.through;
    t.ok(Math.abs(res(P, fits.mae)[ti]) < 1e-9 && Math.abs(res(P, fits.mae)[tj]) < 1e-9, `seed ${seed}: LAD line through two points`);
    for (const d of [0.3, 1, 2.5]) {
        const h = d === m.DELTA ? fits.huber : m.fitHuber(P, d);
        const g = huberEquations(P, h, d);
        t.ok(Math.abs(g.gw) < 1e-9 && Math.abs(g.gb) < 1e-9, `seed ${seed}: Huber δ=${d} estimating equations ${g.gw} ${g.gb}`);
        const L = huberLoss(P, h, d);
        for (const [dw, db] of [[1e-3, 0], [-1e-3, 0], [0, 1e-3], [0, -1e-3], [0.05, -0.05]]) t.ok(L <= huberLoss(P, { w: h.w + dw, b: h.b + db }, d) + 1e-12, 'Huber is a minimum');
    }
    const huge = m.fitHuber(P, 50);
    t.ok(close(huge.w, ols.w, 1e-9) && close(huge.b, ols.b, 1e-9), `seed ${seed}: Huber with a huge δ is least squares`);
    t.ok(close(m.meanLoss(P, fits.mse, 'mse'), mse(P, fits.mse), 1e-12) && close(m.meanLoss(P, fits.mae, 'mae'), mae(P, fits.mae), 1e-12), 'meanLoss');

    // the tour
    const steps = m.generateSteps(P, seed);
    let lastAct = 0;
    const acts = new Set();
    let low = 0, high = 0, lifts = 0;
    steps.forEach((s, i) => {
        t.ok(s.act >= lastAct, 'acts in order');
        lastAct = s.act;
        acts.add(s.act);
        t.ok(s.actName === m.ACTS[s.act - 1].label, 'act name');
        t.ok(clean(s.explanation), () => `seed ${seed} step ${i}: ${s.explanation}`);
        const tex = m.formulaFor(s);
        t.ok(clean(tex) && !/\+ -|- -/.test(tex), () => `seed ${seed} step ${i}: tex ${tex}`);
        if (s.ce === undefined) {
            s.pts.forEach(([, y]) => t.ok(y >= s.yRange[0] && y <= s.yRange[1], `seed ${seed} step ${i}: point inside the plane`));
            t.ok(s.yRange[1] - s.yRange[0] === 12, 'plane height');
        }
        if (s.fits) {
            const o = ownOls(s.pts);
            t.ok(close(s.fits.mse.w, o.w, 1e-9) && close(s.fits.mse.b, o.b, 1e-9), `seed ${seed} step ${i}: step OLS`);
        }
        if (s.costQuestion) {
            const r = res(P, ownOls(P))[s.costQuestion.index];
            t.ok(close(r, s.costQuestion.r, 1e-9), 'cost residual');
            t.ok(Math.abs(Math.abs(r) - 1) > 0.1, 'never within 0.1 of the crossover');
            t.ok(s.costAnswer === (r * r > Math.abs(r) ? 0 : 1), 'cost answer');
            if (Math.abs(r) < 1) low++; else high++;
        }
        if (s.firstLift !== undefined && s.act === 3 && s.slopeBefore !== undefined) {
            const before = ownOls(steps[i - 1].pts), after = ownOls(s.pts);
            t.ok(close(s.slopeBefore, before.w, 1e-9), 'slope before');
            t.ok(s.slopeMove === (after.w > before.w ? 0 : 1), 'slope move');
            t.ok(Math.abs(after.w - before.w) > 0.01, `seed ${seed}: the slope visibly moves (${after.w - before.w})`);
            t.ok(close(s.liftBy, s.pts[s.outlier][1] - steps[i - 1].pts[s.outlier][1], 1e-9), 'lift amount');
            t.ok(s.outlier === 0 || s.outlier === P.length - 1, 'outlier is an end point');
            lifts++;
        }
        if (s.pulls) {
            const per = res(s.pts, s.fits.mse).map(r => 2 * Math.abs(r));
            const share = per[s.outlier] / per.reduce((a, b) => a + b, 0);
            t.ok(close(m.shareOf(s.pts, s.fits.mse, 'mse', s.outlier, m.DELTA, 'pull'), share, 1e-12), 'squared pull share');
            const off = res(s.pts, s.fits.mae).filter(r => Math.abs(r) > 1e-9).length;
            t.ok(close(m.shareOf(s.pts, s.fits.mae, 'mae', s.outlier, m.DELTA, 'pull'), 1 / off, 1e-12), 'absolute pull share is one vote');
        }
        if (s.constant) {
            const ys = s.pts.map(p => p[1]);
            t.ok(close(s.constant.mean, ys.reduce((a, b) => a + b, 0) / ys.length, 1e-12), 'mean');
            t.ok(close(s.constant.median, ownMedian(ys), 1e-12), 'median');
            // they really are the best constants
            const c2 = (c) => ys.reduce((a, y) => a + (c - y) ** 2, 0), c1 = (c) => ys.reduce((a, y) => a + Math.abs(c - y), 0);
            for (const d of [-0.01, 0.01, -0.5, 0.5]) {
                t.ok(c2(s.constant.mean) <= c2(s.constant.mean + d) + 1e-12, 'mean minimises squared');
                t.ok(c1(s.constant.median) <= c1(s.constant.median + d) + 1e-12, 'median minimises absolute');
            }
        }
        if (s.ce !== undefined && !s.done) {
            t.ok(s.explanation.includes(Number(-Math.log(s.ce)).toFixed(3)), `CE value in text for p=${s.ce}`);
        }
    });
    t.ok(acts.size === m.ACTS.length, 'every act');
    t.ok(low === high && low <= 2, `seed ${seed}: balanced cost prompts ${low}/${high}`);
    t.ok(lifts === 3, `seed ${seed}: three lifts`);
    lowTotal += low; highTotal += high;
    const last = steps.filter(s => s.act === 3).at(-1);
    t.ok(Math.abs(Math.abs(last.pts[last.outlier][1]) - m.OUTLIER_AT) < 1e-9, 'outlier lands at the target');

    // prompts
    for (let i = 0; i < steps.length - 1; i++) {
        const p = m.predictFor(steps[i], steps[i + 1]);
        const next = steps[i + 1];
        t.ok(!!p === !!(next.costQuestion || next.firstLift), 'prompt only where planned');
        if (!p) continue;
        t.ok(new Set(p.options).size === p.options.length && p.options.length === 2, 'unique options');
        t.ok(clean(p.question) && clean(p.because), () => `strings ${p.question} ${p.because}`);
        if (next.costQuestion) {
            const r = next.costQuestion.r;
            t.ok(p.correct === (r * r > Math.abs(r) ? 0 : 1) && p.correct === next.costAnswer, 'cost prompt correct');
            t.ok(p.question.includes(Math.abs(r).toFixed(2)), 'question quotes the residual');
            prompts.cost.push({ ...p, r });
        } else {
            const before = ownOls(steps[i].pts), after = ownOls(next.pts);
            t.ok(p.correct === (after.w > before.w ? 0 : 1), 'lift prompt correct');
            t.ok(JSON.stringify(steps[i].pts) !== JSON.stringify(next.pts), 'the jump happens on the revealed step');
            prompts.lift.push({ ...p, up: next.liftBy > 0, right: next.outlier !== 0 });
        }
    }
}

// the misconception card, recomputed with our own fits
{
    const page = m.outlierStudy();
    const { createRng } = await import(new URL('file:///' + root.replace(/\\/g, '/') + '/lib/random.js').href);
    const rng = createRng(41);
    const sum = { mse: 0, mae: 0, huber: 0 };
    for (let k = 0; k < page.count; k++) {
        const P = m.makeData(rng.int(1, 1e9));
        const end = rng.chance(0.5) ? P.length - 1 : 0;
        const dir = rng.chance(0.5) ? 1 : -1;
        const moved = P.map((p, i) => (i === end ? [p[0], p[1] + dir * page.lift] : p));
        sum.mse += Math.abs(ownOls(moved).w - ownOls(P).w);
        sum.mae += Math.abs(ownLad(moved).w - ownLad(P).w);
        sum.huber += Math.abs(m.fitHuber(moved).w - m.fitHuber(P).w);
    }
    t.ok(close(page.mse, sum.mse / page.count, 1e-9), `study squared ${page.mse} vs ${sum.mse / page.count}`);
    // LAD optima can tie along a flat edge; the slope may differ inside the tie, so compare loosely
    t.ok(Math.abs(page.mae - sum.mae / page.count) < 0.01, `study absolute ${page.mae} vs ${sum.mae / page.count}`);
    t.ok(page.mse > page.huber && page.huber > page.mae, 'study order squared > Huber > absolute');
    var studyText = `study over ${page.count}: squared ${page.mse.toFixed(3)}, Huber ${page.huber.toFixed(3)}, absolute ${page.mae.toFixed(3)}`;
}

const costBal = balance(prompts.cost, { 'always squared': () => 0, 'squared when |r| shown ≥ 1 (the rule)': p => (Math.abs(p.r) > 1 ? 0 : 1) });
const liftBal = balance(prompts.lift, { 'increases when the point goes up': p => (p.up ? 0 : 1), 'end and direction (the rule)': p => ((p.up === p.right) ? 0 : 1) });
t.done(`cost prompts: ${costBal.text}; slope prompts: ${liftBal.text}; ${lowTotal} below-1 and ${highTotal} above-1 residuals asked; ${studyText}`);
