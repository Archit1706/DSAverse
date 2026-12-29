// Linear Regression page suite. Ground truth is independent of the page's
// helpers: the closed form from covariance / variance, the MSE and its
// gradient written out here, finite differences, and our own GD loop.
import { loadPage, counter, clean, balance } from './_slice.mjs';
const root = process.argv[2];
const m = await loadPage(root, 'app/machine-learning/linear-regression/page.js', {
    libs: { 'lib/random.js': ['createRng', 'randomSeed'] },
    exports: ['makeData', 'normalEquations', 'criticalRate', 'generateSteps', 'predictFor', 'manyStarts', 'lossOf', 'gradOf',
        'bowlCoefficients', 'formulaFor', 'polyText', 'runDescent', 'W_RANGE', 'B_RANGE', 'MOVES', 'GD_RATE', 'RUN_STEPS', 'N', 'ACTS'],
});
const t = counter('linear-regression');
const mse = (P, w, b) => P.reduce((s, [x, y]) => s + (w * x + b - y) ** 2, 0) / P.length;
const close = (a, b, tol) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
const oneDecimal = (v) => Number.isFinite(v) && Math.abs(Math.round(v * 10) - v * 10) < 1e-9;
function ownFit(P) {
    const n = P.length, mx = P.reduce((s, p) => s + p[0], 0) / n, my = P.reduce((s, p) => s + p[1], 0) / n;
    let sxy = 0, sxx = 0;
    for (const [x, y] of P) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; }
    const w = sxy / sxx;
    return { w, b: my - w * mx };
}
function ownGrad(P, w, b, h = 1e-6) {
    return { gw: (mse(P, w + h, b) - mse(P, w - h, b)) / (2 * h), gb: (mse(P, w, b + h) - mse(P, w, b - h)) / (2 * h) };
}
function ownGD(P, w, b, rate, steps) {
    for (let i = 0; i < steps; i++) {
        let gw = 0, gb = 0;
        for (const [x, y] of P) { const e = w * x + b - y; gw += 2 * e * x / P.length; gb += 2 * e / P.length; }
        w -= rate * gw; b -= rate * gb;
        if (!Number.isFinite(w) || Math.abs(w) > 1e12) return { w: Infinity, b: Infinity };
    }
    return { w, b };
}

const prompts = [];
const SEEDS = 400;
for (let seed = 1; seed <= SEEDS; seed++) {
    const P = m.makeData(seed);
    t.ok(P.length === m.N, `seed ${seed}: ${P.length} points`);
    P.forEach(([x, y], i) => {
        t.ok(oneDecimal(x) && oneDecimal(y), `seed ${seed}: one decimal`);
        if (i) t.ok(P[i - 1][0] <= x, `seed ${seed}: sorted`);
    });

    // closed form
    const ne = m.normalEquations(P), own = ownFit(P);
    t.ok(ne.theta && close(ne.theta.w, own.w, 1e-9) && close(ne.theta.b, own.b, 1e-9), `seed ${seed}: theta ${JSON.stringify(ne.theta)} vs ${JSON.stringify(own)}`);
    const g0 = ownGrad(P, own.w, own.b);
    t.ok(Math.abs(g0.gw) < 1e-6 && Math.abs(g0.gb) < 1e-6, `seed ${seed}: gradient zero at optimum`);
    t.ok(close(ne.det, ne.XtX[0][0] * ne.XtX[1][1] - ne.XtX[0][1] ** 2, 1e-12), 'det');
    t.ok(ne.XtX[1][1] === P.length && close(ne.XtX[0][1], P.reduce((s, p) => s + p[0], 0), 1e-12), 'XtX entries');

    // the bowl's coefficients reproduce the loss everywhere
    const k = m.bowlCoefficients(P);
    for (const [w, b] of [[0, 0], [1.3, -0.7], [-2, 2.5], [0.4, 0.9]]) {
        const q = k.A * w * w + 2 * k.C * w * b + b * b - 2 * k.D * w - 2 * k.E * b + k.F;
        t.ok(close(q, mse(P, w, b), 1e-10), `seed ${seed}: bowl at (${w},${b}) ${q} vs ${mse(P, w, b)}`);
        t.ok(close(m.lossOf(P, w, b), mse(P, w, b), 1e-12), 'lossOf');
        const g = m.gradOf(P, w, b), fd = ownGrad(P, w, b);
        t.ok(close(g.gw, fd.gw, 1e-6) && close(g.gb, fd.gb, 1e-6), `seed ${seed}: gradOf vs finite differences`);
    }

    // step-size threshold: 2 / λmax of the Hessian, computed independently
    const H = [[2 * k.A, 2 * k.C], [2 * k.C, 2]];
    const tr = H[0][0] + H[1][1], dt = H[0][0] * H[1][1] - H[0][1] ** 2;
    const lmax = tr / 2 + Math.sqrt(tr * tr / 4 - dt);
    t.ok(close(m.criticalRate(P), 2 / lmax, 1e-10), `seed ${seed}: crit`);
    if (seed <= 60) {
        const crit = 2 / lmax;
        const conv = ownGD(P, -1, 3, crit * 0.97, 6000), div = ownGD(P, -1, 3, crit * 1.03, 6000);
        t.ok(Math.hypot(conv.w - own.w, conv.b - own.b) < 1e-3, `seed ${seed}: converges below crit`);
        t.ok(!Number.isFinite(div.w) || Math.hypot(div.w - own.w, div.b - own.b) > 10, `seed ${seed}: diverges above crit`);
    }

    // the tour
    const steps = m.generateSteps(P, seed);
    let lastAct = 0;
    const seenActs = new Set();
    const corners = new Set();
    const moves = [];
    steps.forEach((s, i) => {
        t.ok(s.act >= lastAct, `seed ${seed}: acts in order`);
        lastAct = s.act;
        seenActs.add(s.act);
        t.ok(s.actName === m.ACTS[s.act - 1].label, 'act name');
        t.ok(clean(s.explanation) && !/\+ −|− −|\+ \+/.test(s.explanation), () => `seed ${seed} step ${i}: explanation ${s.explanation}`);
        t.ok(Number.isFinite(s.line.w) && Number.isFinite(s.line.b), `seed ${seed} step ${i}: line finite`);
        const tex = m.formulaFor(s);
        t.ok(clean(tex) && !/\+ -|- -/.test(tex), () => `seed ${seed} step ${i}: tex ${tex}`);
        if (s.act === 4 && !s.firstStep && s.trail.length === 1) {
            const st = s.line;
            t.ok(st.w >= m.W_RANGE[0] && st.w <= m.W_RANGE[1] && st.b >= m.B_RANGE[0] && st.b <= m.B_RANGE[1], `seed ${seed}: start inside the drawn bowl`);
            corners.add(`${Math.sign(st.w - own.w)},${Math.sign(st.b - own.b)}`);
        }
        if (s.firstStep) {
            const g = ownGrad(P, s.prev.w, s.prev.b);
            const ew = s.prev.w - m.GD_RATE * g.gw, eb = s.prev.b - m.GD_RATE * g.gb;
            t.ok(close(s.line.w, ew, 1e-7) && close(s.line.b, eb, 1e-7), `seed ${seed}: first step arithmetic`);
            const truth = (ew > s.prev.w ? 0 : 2) + (eb > s.prev.b ? 0 : 1);
            t.ok(s.move === truth, `seed ${seed}: move label`);
            t.ok(s.explanation.includes(m.MOVES[truth]), `seed ${seed}: explanation names the move`);
            t.ok(mse(P, ew, eb) < mse(P, s.prev.w, s.prev.b), `seed ${seed}: first step lowers the loss`);
            moves.push(truth);
            const end = steps[i + 1];
            const gd = ownGD(P, s.prev.w, s.prev.b, m.GD_RATE, m.RUN_STEPS);
            t.ok(close(end.line.w, gd.w, 1e-9) && close(end.line.b, gd.b, 1e-9), `seed ${seed}: ${m.RUN_STEPS}-step run`);
            t.ok(mse(P, gd.w, gd.b) < mse(P, ew, eb), `seed ${seed}: run keeps falling`);
        }
        if (s.matrices === 'solve') t.ok(close(s.line.w, own.w, 1e-9) && close(s.line.b, own.b, 1e-9), 'solve step shows the closed form');
    });
    t.ok(seenActs.size === m.ACTS.length, `seed ${seed}: every act`);
    t.ok(corners.size === 4, `seed ${seed}: four distinct corners (${[...corners]})`);
    t.ok(moves.length === 4, `seed ${seed}: four first steps`);
    const final = steps.find(s => s.act === 6);
    t.ok(Math.hypot(final.line.w - own.w, final.line.b - own.b) < 1e-8, `seed ${seed}: 2000-step GD equals the formula`);

    // predictions
    let slot = 0;
    for (let i = 0; i < steps.length - 1; i++) {
        const p = m.predictFor(steps[i], steps[i + 1]);
        const next = steps[i + 1];
        t.ok(!!p === !!next.firstStep, `seed ${seed} step ${i}: prompt only before a first step`);
        if (!p) continue;
        const g = ownGrad(P, next.prev.w, next.prev.b);
        const truth = (-g.gw > 0 ? 0 : 2) + (-g.gb > 0 ? 0 : 1);
        t.ok(p.correct === truth && p.correct === next.move, `seed ${seed}: prompt correct`);
        t.ok(new Set(p.options).size === p.options.length && p.options.length === 4, 'unique options');
        t.ok(clean(p.question) && clean(p.because), 'prompt strings');
        t.ok(steps[i].line.w === next.prev.w && steps[i].line.b === next.prev.b, 'prompt shown on the start being asked about');
        prompts.push({ ...p, slot: slot++, prev: next.prev, own });
    }
    t.ok(new Set(moves).size === 4, `seed ${seed}: each move once per tour`);
}

// singular XᵀX: every x equal
for (let i = 0; i < 50; i++) {
    const P = m.makeData(1000 + i).map(([, y]) => [1.5, y]);
    t.ok(m.normalEquations(P).theta === null, 'same x: no unique theta');
    const g = ownGD(P, 0, 0, m.criticalRate(P) * 0.5, 4000);
    const my = P.reduce((s, p) => s + p[1], 0) / P.length;
    t.ok(Math.abs(g.w * 1.5 + g.b - my) < 1e-6, 'GD still reaches the trough floor');
}

// the misconception card's measurement
for (const seed of [14, 3, 77, 210, 999]) {
    const r = m.manyStarts(m.makeData(seed));
    t.ok(r.count === 200 && r.worst < 1e-9, `manyStarts seed ${seed}: worst ${r.worst}`);
}
const shown = m.manyStarts(m.makeData(14));

t.ok(m.polyText([[5.5, 'w²'], [-1.3, 'wb'], [1, 'b²'], [-6.42, 'w'], [0.4, 'b'], [2.68, '']]) === '5.50w² − 1.30wb + b² − 6.42w + 0.40b + 2.68', 'polyText');

const bal = balance(prompts, {
    'opposite corner (reading the residuals)': p => (p.prev.w < p.own.w ? 0 : 2) + (p.prev.b < p.own.b ? 0 : 1),
    'by slot (0,1,2,3)': p => p.slot,
    'tilt toward slope 0.6, always lift': p => (p.prev.w < 0.6 ? 0 : 2),
});
t.done(`${bal.text}; misconception worst gap over 200 starts ${shown.worst.toExponential(2)}`);
