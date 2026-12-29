// Optimizers: every trajectory against the engine's own createOptimizer (lib/ml/mlp.js) and
// against closed forms where they exist (SGD's geometric decay, the first RMSProp and Adam
// steps); gradients against finite differences; the turned ravine against rotation; the
// floor rules (reach and leave) against brute-force definitions; 600 tours (step layout, every
// quoted number, every claim in the text, prompts against an independent recurrence and the next
// real step, what the arrows show, RMSProp leaving the floor); prompt balance; the turned-ravine
// and staying-on-the-floor studies rerun with the engine; the PyTorch snippet run for real.
import { loadPage, counter, clean, balance } from './_slice.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';

const root = process.argv[2];
const REL = 'app/neural-networks/optimizers/page.js';
const m = await loadPage(root, REL, {
    libs: { 'lib/random.js': ['createRng', 'randomSeed'] },
    exports: ['A', 'B', 'turn', 'unturn', 'SURFACES', 'OPTIMIZERS', 'DEFAULTS', 'EPS', 'TOL', 'STAY', 'HORIZON', 'LONG', 'descend', 'reachStep', 'leaveStep', 'visible',
        'numD', 'num', 'sig', 'tourOf', 'TOUR_STEPS', 'DEFAULT_SEED', 'ACTS', 'generateSteps', 'predictFor', 'TURN_STUDY', 'STAY_STUDY'],
});
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);
const { createOptimizer } = await import(pathToFileURL(path.join(root, 'lib/ml/mlp.js')).href);
const src = fs.readFileSync(path.join(root, REL), 'utf8');
const t = counter('optimizers');
const near = (a, b, tol = 1e-12) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
const KEYS = ['sgd', 'momentum', 'rmsprop', 'adam'];
const C = Math.SQRT1_2;

// ── independent pieces ─────────────────────────────────────────────────
const fA = ([x, y]) => 0.01 * x * x + 2 * y * y;
const fT = ([x, y]) => { const u = (x + y) / Math.SQRT2, w = (y - x) / Math.SQRT2; return 0.01 * u * u + 2 * w * w; };
const F = { aligned: fA, turned: fT };
const fd = (f, p, h = 1e-6) => [(f([p[0] + h, p[1]]) - f([p[0] - h, p[1]])) / (2 * h), (f([p[0], p[1] + h]) - f([p[0], p[1] - h])) / (2 * h)];
const ENGINE_OPTS = {
    sgd: (hp) => ({ type: 'sgd', lr: hp.lr }),
    momentum: (hp) => ({ type: 'momentum', lr: hp.lr, momentum: hp.mu }),
    rmsprop: (hp) => ({ type: 'rmsprop', lr: hp.lr, beta2: hp.beta, eps: 1e-8 }),
    adam: (hp) => ({ type: 'adam', lr: hp.lr, beta1: hp.beta1, beta2: hp.beta2, eps: 1e-8 }),
};
/** The engine's optimizer on a two-parameter "net"; the gradient comes from the page's surface
    (checked against finite differences separately). Returns the visited points. */
function engineRun(key, hp, start, steps, surface) {
    const net = { W: [Float64Array.from(start)], b: [new Float64Array(0)] };
    const opt = createOptimizer(net, ENGINE_OPTS[key](hp));
    const pts = [[...start]];
    for (let k = 0; k < steps; k++) {
        const g = m.SURFACES[surface].grad([net.W[0][0], net.W[0][1]]);
        opt.step({ gradW: [g], gradB: [[]] });
        const p = [net.W[0][0], net.W[0][1]];
        if (!(Math.abs(p[0]) < 1e6 && Math.abs(p[1]) < 1e6)) break;
        pts.push(p);
    }
    return pts;
}
/** On the floor from k ≤ 600: losses k … k + 49 are all below 0.001 (checked for each k directly).
    Leaves at the first step from there with a loss of 0.001 or more. */
function reachBrute(losses) {
    for (let k = 0; k <= 600 && k + 50 <= losses.length; k++) {
        let ok = true;
        for (let j = k; j < k + 50; j++) if (!(losses[j] < 1e-3)) { ok = false; break; }
        if (ok) return k;
    }
    return null;
}
function leaveBrute(losses, r) {
    if (r === null) return null;
    for (let k = r; k < losses.length; k++) if (losses[k] >= 1e-3) return k;
    return null;
}
const fmt = (v, d = 4) => { const r = Math.round(v * 10 ** d) / 10 ** d; let s = r.toFixed(d); if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, ''); if (s === '-0') s = '0'; return s.replace('-', '−'); };
const P = (p) => `(${fmt(p[0])}, ${fmt(p[1])})`;
const balancedBraces = (s) => { let d = 0; for (const ch of s.replace(/\\[{}]/g, '')) { if (ch === '{') d++; if (ch === '}') d--; if (d < 0) return false; } return d === 0; };

// ── 1. constants, surfaces, gradients ──────────────────────────────────
t.ok(m.A === 0.01 && m.B === 2 && m.EPS === 1e-8 && m.TOL === 1e-3 && m.STAY === 50 && m.HORIZON === 600 && m.LONG === 1200, 'constants');
t.ok(JSON.stringify(m.DEFAULTS) === JSON.stringify({ sgd: { lr: 0.45 }, momentum: { lr: 0.15, mu: 0.9 }, rmsprop: { lr: 0.03, beta: 0.99 }, adam: { lr: 0.1, beta1: 0.9, beta2: 0.999 } }), 'defaults');
t.ok(JSON.stringify(m.OPTIMIZERS.map(o => o.key)) === JSON.stringify(KEYS), 'optimizer order');
t.ok(new Set(m.OPTIMIZERS.map(o => o.color)).size === 4, 'distinct colours');
{
    const rng = createRng(1);
    for (let i = 0; i < 4000; i++) {
        const p = [rng.next() * 8 - 4, rng.next() * 8 - 4];
        for (const s of ['aligned', 'turned']) {
            t.ok(near(m.SURFACES[s].f(p), F[s](p), 1e-14), `f ${s}`);
            const g = m.SURFACES[s].grad(p), n = fd(F[s], p);
            t.ok(Math.abs(g[0] - n[0]) < 1e-6 && Math.abs(g[1] - n[1]) < 1e-6, () => `grad ${s} ${g} vs ${n}`);
        }
        // turning: the turned surface at a turned point equals the ravine at the point
        t.ok(near(m.SURFACES.turned.f(m.turn(p)), fA(p), 1e-12), 'turned height');
        const back = m.unturn(m.turn(p));
        t.ok(Math.abs(back[0] - p[0]) < 1e-14 && Math.abs(back[1] - p[1]) < 1e-14, 'unturn ∘ turn');
        const tp = m.turn(p);
        t.ok(near(tp[0], C * p[0] - C * p[1], 1e-15) && near(tp[1], C * p[0] + C * p[1], 1e-15) && near(Math.hypot(...tp), Math.hypot(...p), 1e-14), 'turn is a 45° rotation');
    }
    // the curvatures: 0.02 along x, 4 across y; turned along the diagonals
    const h = 1e-3, curv = (f, d) => (f([d[0] * h, d[1] * h]) - 2 * f([0, 0]) + f([-d[0] * h, -d[1] * h])) / (h * h);
    t.ok(near(curv(fA, [1, 0]), 0.02, 1e-6) && near(curv(fA, [0, 1]), 4, 1e-6), 'aligned curvatures');
    t.ok(near(curv(fT, [C, C]), 0.02, 1e-6) && near(curv(fT, [-C, C]), 4, 1e-6), 'turned curvatures');
}

// ── 2. descend against the engine and closed forms ─────────────────────
{
    const rng = createRng(2);
    let worst = 0;
    for (let i = 0; i < 240; i++) {
        const start = [rng.next() * 6 - 3, rng.next() * 6 - 3];
        const hp = {
            sgd: { lr: 0.05 + 0.5 * rng.next() },
            momentum: { lr: 0.01 + 0.45 * rng.next(), mu: 0.99 * rng.next() },
            rmsprop: { lr: 0.005 + 0.095 * rng.next(), beta: 0.8 + 0.199 * rng.next() },
            adam: { lr: 0.01 + rng.next(), beta1: 0.9, beta2: 0.999 },
        };
        for (const surface of ['aligned', 'turned']) for (const key of KEYS) {
            const tr = m.descend(key, hp[key], start, 300, surface);
            const eng = engineRun(key, hp[key], start, 300, surface);
            t.ok(tr.length === eng.length, () => `${key} ${surface} length ${tr.length} vs ${eng.length}`);
            for (let k = 0; k < Math.min(tr.length, eng.length); k++) {
                const d = Math.max(Math.abs(tr[k].p[0] - eng[k][0]), Math.abs(tr[k].p[1] - eng[k][1]));
                worst = Math.max(worst, d);
                if (d > 0) { t.ok(false, () => `${key} ${surface} step ${k}: page ${tr[k].p} engine ${eng[k]}`); break; }
            }
            for (let k = 1; k < tr.length; k++) {
                const s = tr[k], prev = tr[k - 1];
                if (k % 37 === 0) {
                    t.ok(near(s.loss, F[surface](s.p), 1e-13), 'loss is f(θ)');
                    t.ok(near(s.move[0], s.p[0] - prev.p[0], 1e-9) && near(s.move[1], s.p[1] - prev.p[1], 1e-9), 'move is the difference');
                    t.ok(s.t === k, 'state index');
                }
            }
        }
    }
    t.ok(worst === 0, `page and engine agree exactly (worst ${worst})`);
    // closed forms on the aligned ravine
    for (let i = 0; i < 200; i++) {
        const start = [rng.next() * 6 - 3, rng.next() * 6 - 3], lr = 0.05 + 0.4 * rng.next();
        const tr = m.descend('sgd', { lr }, start, 50);
        for (const k of [1, 7, 50]) t.ok(near(tr[k].p[0], start[0] * (1 - 0.02 * lr) ** k, 1e-10) && near(tr[k].p[1], start[1] * (1 - 4 * lr) ** k, 1e-10), 'SGD geometric decay');
        const r1 = m.descend('rmsprop', { lr: 0.03, beta: 0.99 }, start, 1)[1];
        const g1 = [0.02 * start[0], 4 * start[1]];
        const rms1 = (g) => 0.03 * Math.abs(g) / (0.1 * Math.abs(g) + 1e-8), adam1 = (g) => 0.1 * Math.abs(g) / (Math.abs(g) + 1e-8);
        t.ok(near(Math.abs(r1.move[0]), rms1(g1[0]), 1e-12) && near(Math.abs(r1.move[1]), rms1(g1[1]), 1e-12), () => `RMSProp first step ${r1.move}`);
        const a1 = m.descend('adam', m.DEFAULTS.adam, start, 1)[1];
        t.ok(near(Math.abs(a1.move[0]), adam1(g1[0]), 1e-12) && near(Math.abs(a1.move[1]), adam1(g1[1]), 1e-12), () => `Adam first step ${a1.move}`);
        t.ok(near(a1.mh[0], 0.02 * start[0], 1e-12) && near(a1.vh[1], (4 * start[1]) ** 2, 1e-9), 'Adam corrected buffers equal g and g² on step 1');
        // without bias correction the first step would be 0.1 × 0.1 / √0.001 = 0.316
        t.ok(near(0.1 * 0.1 / Math.sqrt(0.001), 0.31622776601683794, 1e-12), '3.16 factor');
    }
    // a run that blows up stops where it leaves
    const blown = m.descend('sgd', { lr: 0.6 }, [1, 1], 1200);
    t.ok(blown.length < 1201 && m.reachStep(blown) === null, 'SGD past 0.5 blows up and never reaches the floor');
    // a dip below 0.001 mid-swing does not count: momentum 0.99 from the default start
    const heavy = m.descend('momentum', { lr: 0.15, mu: 0.99 }, [-2.6, 1.1], 1200);
    const hl = heavy.map(s => s.loss);
    const dips = heavy.slice(1, 601).filter((s, i) => s.loss < 1e-3 && heavy[i].loss >= 1e-3).length;
    const firstDip = hl.findIndex(l => l < 1e-3);
    t.ok(m.reachStep(heavy) === reachBrute(hl) && dips >= 1 && (m.reachStep(heavy) === null || firstDip < m.reachStep(heavy)), () => `μ = 0.99 dips ${dips} times (first ${firstDip}), reach ${m.reachStep(heavy)}`);
    // the same at μ = 0.9: the first dip comes before the floor
    const light = m.descend('momentum', m.DEFAULTS.momentum, [-2.6, 1.1], 1200).map(s => s.loss);
    t.ok(light.findIndex(l => l < 1e-3) < reachBrute(light), 'momentum passes through the floor before staying');
    const vis = m.visible(blown.map(s => s.p));
    t.ok(vis.length < blown.length && vis.every(p => Math.abs(p[0]) <= 4 && Math.abs(p[1]) <= 4), 'visible cuts at the box');
}

// ── 3. the floor rules ─────────────────────────────────────────────────
{
    const rng = createRng(3);
    let leaves = 0;
    for (let i = 0; i < 400; i++) {
        const key = KEYS[i % 4];
        const hp = key === 'momentum' ? { lr: 0.15, mu: 0.8 + 0.19 * rng.next() } : key === 'adam' ? { ...m.DEFAULTS.adam, lr: 0.05 + rng.next() } : m.DEFAULTS[key];
        const tr = m.descend(key, hp, [rng.next() * 6 - 3, rng.next() * 2.4 - 1.2], 1200, rng.chance(0.5) ? 'turned' : 'aligned');
        const L = tr.map(s => s.loss), r = m.reachStep(tr);
        t.ok(r === reachBrute(L), () => `reach ${key} ${r} vs ${reachBrute(L)}`);
        t.ok(m.leaveStep(tr, r) === leaveBrute(L, r), () => `leave ${key}`);
        if (m.leaveStep(tr, r) !== null) { leaves++; t.ok(m.leaveStep(tr, r) >= r + 50, 'leaves only after the 50 steps'); }
    }
    t.ok(leaves > 20, `some runs leave the floor (${leaves})`);
    // a short trace never reaches: the 50 steps must exist
    t.ok(m.reachStep(m.descend('adam', m.DEFAULTS.adam, [0.01, 0.01], 30)) === null, 'needs 50 steps to exist');
}

// ── 4. formatting ──────────────────────────────────────────────────────
t.ok(m.num(-0.00001) === '0' && m.num(-2.57664) === '−2.5766' && m.num(10) === '10' && m.num(0.5) === '0.5', 'num');
t.ok(m.sig(0.0000270400) === '0.000027' && m.sig(-0.00148) === '−0.00148' && m.sig(0.0484) === '0.0484' && m.sig(0) === '0', () => `sig ${m.sig(0.00002704)} ${m.sig(-0.00148)}`);

// ── 5. tours ───────────────────────────────────────────────────────────
const SEEDS = 600;
const prompts = [];
const ACT_LAYOUT = '1,1,1,1,1,2,2,2,2,2,2,2,2,2,2,3,3,3,3,3,4,4,4,4,4,5,5,5,5';
let turnedSame = 0, turnedSlower = 0, edgeTours = 0, rmsLeaves = 0, othersStay = 0;
const effs = [], crosses = [];
const NAMES = { sgd: 'SGD', momentum: 'Momentum', rmsprop: 'RMSProp', adam: 'Adam' };
const PROSE = { sgd: 'SGD', momentum: 'momentum', rmsprop: 'RMSProp', adam: 'Adam' };
const sigT = (v) => m.sig(v);   // the formatter itself is checked in section 4
for (let seed = 1; seed <= SEEDS; seed++) {
    const T = m.tourOf(seed);
    const steps = m.generateSteps(seed);
    const { start } = T;
    t.ok(Number.isInteger(Math.round(start[0] * 10)) && Math.abs(start[0]) >= 2 && Math.abs(start[0]) <= 2.7 && Math.abs(start[1]) >= 0.4 && Math.abs(start[1]) <= 1.2, `start ${start}`);
    t.ok(steps.map(s => s.act).join(',') === ACT_LAYOUT, () => `layout ${steps.map(s => s.act)}`);
    // independent runs from this start
    const indep = Object.fromEntries(KEYS.map(k => [k, engineRun(k, m.DEFAULTS[k], start, 1200, 'aligned')]));
    const lossOf = (k) => indep[k].map(fA);
    const reachOf = (k) => reachBrute(lossOf(k));
    const leaveOf = (k) => leaveBrute(lossOf(k), reachOf(k));
    for (const k of KEYS) t.ok(T.reach[k] === reachOf(k) && T.leave[k] === leaveOf(k) && indep[k].length === 1201, () => `tour reach/leave ${k}`);
    const rt = (k) => (reachOf(k) === null ? 'not within 600 steps' : `at step ${reachOf(k)}`);
    const floorList = (keys) => keys.map(k => `${NAMES[k]} ${rt(k)}`).join(', ');
    for (const s of steps) {
        t.ok(clean(s.explanation) && s.explanation.length > 40, () => `explanation ${seed} ${s.explanation}`);
        t.ok(typeof s.tex === 'string' && clean(s.tex) && balancedBraces(s.tex) && !s.tex.includes('−'), () => `tex ${seed} ${s.tex}`);
        for (const p of s.paths) t.ok(KEYS.includes(p.key) && p.upto >= 0 && p.upto <= (s.kind === 'stay' ? 1200 : 80), 'path spec');
        t.ok(!!s.chart === (s.kind === 'stay'), 'only the staying step draws the chart');
        if (s.opt) {
            const st = T.traces[s.opt][s.k];
            t.ok(s.state && s.state.t === s.k && s.state.p[0] === st.p[0] && s.state.p[1] === st.p[1] && s.state.m[1] === st.m[1], 'step carries its state');
            t.ok(near(st.p[0], indep[s.opt][s.k][0], 0) && near(st.p[1], indep[s.opt][s.k][1], 0), 'state matches engine');
        }
    }
    const sgdS = steps.filter(s => s.kind === 'sgd'), momS = steps.filter(s => s.kind === 'mom'), rmsS = steps.filter(s => s.kind === 'rms'), adS = steps.filter(s => s.kind === 'adam');
    t.ok(sgdS.length === 3 && momS.length === 8 && rmsS.length === 3 && adS.length === 3, 'step counts');
    // intro
    const g0 = [0.02 * start[0], 4 * start[1]];
    t.ok(steps[0].explanation.includes(`start at ${P(start)}, loss ${fmt(fA(start))}`) && steps[0].explanation.includes(`gradient is ${P(g0)}: ${Math.round(Math.abs(g0[1] / g0[0]))} times`), () => `intro ${steps[0].explanation}`);
    // SGD steps
    sgdS.forEach((s, i) => {
        const k = i + 1, p = indep.sgd[k], q = indep.sgd[k - 1];
        t.ok(s.explanation.includes(`x moves ${fmt(p[0] - q[0])} and y moves ${fmt(p[1] - q[1])}`) && s.explanation.includes(`Now at ${P(p)}, loss ${fmt(fA(p))}`), () => `sgd ${k} ${s.explanation}`);
        t.ok(Math.sign(p[1]) === -Math.sign(q[1]), 'SGD y crosses the floor every step');
    });
    t.ok(sgdS[2].explanation.includes(`x has moved ${fmt(indep.sgd[3][0] - start[0])} in total`), 'three-step x total');
    const sgdSum = steps[4];
    t.ok(Math.abs(indep.sgd[60][1]) < 1e-3 && sgdSum.explanation.includes(`x is still at ${fmt(indep.sgd[60][0])}`), 'SGD summary: zig-zag gone, x far');
    t.ok(reachOf('sgd') !== null && sgdSum.explanation.includes(`SGD gets there at step ${reachOf('sgd')}.`) && sgdSum.tex.includes(`on the floor from step } ${reachOf('sgd')}`), () => `SGD floor quoted ${sgdSum.explanation}`);
    t.ok(steps[14].explanation.includes(`On the floor: ${floorList(['momentum', 'sgd'])}.`), () => `momentum floor ${steps[14].explanation}`);
    t.ok(steps[19].explanation.includes(`On the floor: ${floorList(['rmsprop', 'momentum', 'sgd'])}.`), () => `rmsprop floor ${steps[19].explanation}`);
    t.ok(steps[24].explanation.includes(`On the floor: ${floorList(['adam'])}.`), () => `adam floor ${steps[24].explanation}`);
    // momentum steps: m recurrence, arrows, notes
    let mm = [0, 0];
    momS.forEach((s, i) => {
        const k = i + 1, p = indep.momentum[k], q = indep.momentum[k - 1];
        const g = [0.02 * q[0], 4 * q[1]];
        const mNew = [0.9 * mm[0] + g[0], 0.9 * mm[1] + g[1]];
        t.ok(near(s.state.m[0], mNew[0], 1e-12) && near(s.state.m[1], mNew[1], 1e-12), 'momentum buffer');
        t.ok(near(p[0], q[0] - 0.15 * mNew[0], 1e-12) && near(p[1], q[1] - 0.15 * mNew[1], 1e-12), 'momentum move');
        t.ok(s.explanation.includes(`m = 0.9 × ${P(mm)} + ${P(g)} = ${P(mNew)}`) && s.explanation.includes(`to ${P(p)}, loss ${fmt(fA(p))}`), () => `mom ${k} ${s.explanation}`);
        // arrows: carry = −0.135 m, push = −0.15 ∇f(here); together they are the next move
        const gHere = [0.02 * p[0], 4 * p[1]];
        const carry = s.arrows.find(a => a.label === 'carry'), push = s.arrows.find(a => a.label === 'push');
        t.ok(carry && push, 'two arrows');
        const cv = [carry.to[0] - carry.from[0], carry.to[1] - carry.from[1]], pv = [push.to[0] - push.from[0], push.to[1] - push.from[1]];
        t.ok(near(cv[1], -0.135 * mNew[1], 1e-12) && near(pv[1], -0.15 * gHere[1], 1e-12), 'arrow vectors');
        if (k < 8) {
            const nx = indep.momentum[k + 1];
            t.ok(near(cv[0] + pv[0], nx[0] - p[0], 1e-9) && near(cv[1] + pv[1], nx[1] - p[1], 1e-9), 'carry + push = next move');
        }
        // the note on who won the previous clash
        const prevClash = mm[1] * g[1] < 0;
        if (k > 1 && prevClash) {
            const velocityWon = Math.sign(mNew[1]) === Math.sign(mm[1]);
            t.ok(s.explanation.includes(velocityWon ? 'The carried velocity beat the push' : 'The push beat the carried velocity'), () => `clash note ${k}`);
            t.ok(s.explanation.includes(p[1] - q[1] > 0 ? 'up' : 'down'), 'clash direction');
        }
        const clashNow = mNew[1] * gHere[1] < 0;
        t.ok(s.clash === clashNow && s.explanation.includes('Now the two arrows disagree about y.') === clashNow, 'clash flag and text');
        mm = mNew;
    });
    const clashes = momS.filter(s => s.clash && s.k < 8).map(s => s.k);
    t.ok(JSON.stringify(clashes) === JSON.stringify(T.clashes) && JSON.stringify(clashes) === '[2,3,6,7]', () => `clashes ${clashes}`);
    t.ok(momS.filter(s => s.ask).length === 1 && T.clashes.includes(T.askAt), 'exactly one prompt per tour, on a clash');
    const momSum = steps[14];
    const ten = indep.momentum[10], sgdTen = indep.sgd[10];
    const m10 = engineRun('momentum', m.DEFAULTS.momentum, start, 10, 'aligned');   // re-derive m_x at 10
    t.ok(m10.length === 11, 'momentum 10');
    t.ok(momSum.state.t === 60 && T.traces.momentum[10].m[0] / (0.02 * ten[0]) > 1, 'velocity built up along x');
    t.ok(momSum.explanation.includes(`x had covered ${fmt(Math.abs(ten[0] - start[0]))}, against SGD's ${fmt(Math.abs(sgdTen[0] - start[0]))}`) && Math.abs(ten[0] - start[0]) > Math.abs(sgdTen[0] - start[0]), 'momentum covers more');
    // RMSProp
    rmsS.forEach((s, i) => {
        const k = i + 1, p = indep.rmsprop[k], q = indep.rmsprop[k - 1];
        t.ok(s.explanation.includes(`to ${P(p)}, loss ${fmt(fA(p))}`), () => `rms ${k}`);
        if (k === 1) t.ok(Math.abs(Math.abs(p[0] - q[0]) - 0.3) < 1e-5 && Math.abs(Math.abs(p[1] - q[1]) - 0.3) < 1e-5, 'first RMSProp step 0.3 each');
        else {
            const bigger = Math.abs(p[0] - q[0]) > Math.abs(p[1] - q[1]);
            t.ok(s.explanation.includes(bigger ? 'the flat direction is now taking the bigger steps' : 'the steep direction takes the bigger step'), 'RMSProp size note');
        }
    });
    // Adam
    adS.forEach((s, i) => {
        const k = i + 1, p = indep.adam[k];
        t.ok(s.explanation.includes(`to ${P(p)}, loss ${fmt(fA(p))}`), () => `adam ${k}`);
        if (k === 1) t.ok(Math.abs(Math.abs(p[0] - start[0]) - 0.1) < 1e-5 && Math.abs(Math.abs(p[1] - start[1]) - 0.1) < 1e-5, 'first Adam step 0.1 each');
    });
    const adamSum = steps[24];
    let crossings = 0;
    for (let k = 1; k <= 60; k++) if (indep.adam[k][1] * indep.adam[k - 1][1] < 0) crossings++;
    t.ok(crossings >= 2 && adamSum.explanation.includes(`y changed sign ${crossings} times`), () => `adam crossings ${crossings}`);
    t.ok(adamSum.explanation.includes(`covered ${fmt(Math.abs(indep.adam[10][0] - start[0]))} in 10 steps, SGD ${fmt(Math.abs(sgdTen[0] - start[0]))}`) && Math.abs(indep.adam[10][0] - start[0]) > Math.abs(sgdTen[0] - start[0]), 'Adam does not crawl');
    // race
    const S = (k) => reachOf(k) ?? Infinity;
    const edge = Math.max(S('rmsprop'), S('adam')) < Math.min(S('momentum'), S('sgd'));
    if (edge) edgeTours++;
    t.ok(steps[26].explanation.includes(edge ? 'The two per-coordinate methods finish first' : 'do not both finish first'), 'race edge sentence');
    const order = [...KEYS].sort((a, b) => S(a) - S(b));
    t.ok(steps[26].explanation.includes(`On the floor (under 0.001 for 50 steps in a row): ${floorList(order)}.`), () => `race order ${steps[26].explanation}`);
    // staying on the floor: run on to 1,200
    const stay = steps[27];
    t.ok(stay.kind === 'stay' && stay.act === 5 && stay.state === null && stay.paths.every(p => p.upto === 1200), 'staying step');
    const stayers = KEYS.filter(k => reachOf(k) !== null && leaveOf(k) === null);
    if (['sgd', 'momentum', 'adam'].every(k => stayers.includes(k))) othersStay++;
    if (stayers.length) {
        const words = stayers.map(k => PROSE[k]);
        const phrase = words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
        t.ok(stay.explanation.includes(`${phrase[0].toUpperCase()}${phrase.slice(1)} stay${stayers.length === 1 ? 's' : ''} on the floor.`), () => `stayers ${stay.explanation}`);
    }
    const SS = m.STAY_STUDY;
    t.ok(stay.explanation.includes(`Over 1,000 starts RMSProp climbed back out in all 1,000 (median step ${SS.rmspropMedian})`) && stay.explanation.includes(`only around step ${SS.adamMedian.toLocaleString('en-US')}`), 'study quoted');
    const rr = reachOf('rmsprop'), rl = leaveOf('rmsprop');
    if (rr !== null && rl !== null) {
        rmsLeaves++;
        const L = lossOf('rmsprop');
        let peakAt = rr;
        for (let k = rr; k < L.length; k++) if (L[k] > L[peakAt]) peakAt = k;
        // v across y, rebuilt from the points: v ← 0.99v + 0.01 (4y)², using the gradient at the previous point
        const vy = [0];
        for (let k = 1; k < indep.rmsprop.length; k++) vy.push(0.99 * vy[k - 1] + 0.01 * (4 * indep.rmsprop[k - 1][1]) ** 2);
        const eff = (k) => 0.03 / (Math.sqrt(vy[k]) + 1e-8);
        let effAt = rr;
        for (let k = rr; k <= rl; k++) if (eff(k) > eff(effAt)) effAt = k;
        let crossAt = rr;
        while (crossAt <= rl && !(eff(crossAt) > 0.5)) crossAt++;
        const e = eff(effAt);
        effs.push(e);
        crosses.push([crossAt, rl - crossAt, Math.abs(indep.rmsprop[crossAt][1])]);
        t.ok(e > 0.5 && crossAt < rl && eff(crossAt - 1) <= 0.5, () => `η/√v passed 0.5 before leaving (${e}, at ${crossAt})`);
        t.ok(Math.abs(indep.rmsprop[crossAt][1]) < 1e-6, () => `y close to 0 when the limit is passed: ${indep.rmsprop[crossAt][1]}`);
        const p = indep.rmsprop[rl];
        t.ok(2 * p[1] ** 2 > 0.01 * p[0] ** 2, 'leaving is across y');
        t.ok(stay.explanation.includes(`back over 0.001 at step ${rl} and peaks at ${sigT(L[peakAt])} at step ${peakAt}`), () => `rms leave ${stay.explanation}`);
        t.ok(stay.explanation.includes(`At step ${crossAt} it passed 0.5, the same limit that capped SGD in act 1, and by step ${effAt} it was 0.03 / ${sigT(Math.sqrt(vy[effAt]))} = ${fmt(e)}.`), () => `eff ${crossAt} ${effAt} ${fmt(e)} ${stay.explanation}`);
        t.ok(stay.explanation.includes(`the loss shows it only at step ${rl}`) && stay.explanation.startsWith('Run all four on to step 1,200.'), 'staying text');
        t.ok(stay.tex.includes(`step } ${effAt}`) && stay.tex.includes(`step } ${rl}`), 'staying tex');
    }
    // the wrap claim: turned, start included — SGD and momentum identical, RMSProp and Adam slower
    const turned = Object.fromEntries(KEYS.map(k => [k, reachBrute(engineRun(k, m.DEFAULTS[k], m.turn(start), 650, 'turned').map(fT))]));
    if (turned.sgd === reachOf('sgd') && turned.momentum === reachOf('momentum')) turnedSame++;
    if ((turned.rmsprop ?? Infinity) > S('rmsprop') && (turned.adam ?? Infinity) > S('adam')) turnedSlower++;
    // prompts
    for (let i = 0; i + 1 < steps.length; i++) {
        const q = m.predictFor(steps[i], steps[i + 1]);
        if (!steps[i].ask) { t.ok(q === null, 'no prompt off the asked step'); continue; }
        t.ok(q && q.options.length === 2 && new Set(q.options).size === 2 && clean(q.question) && clean(q.because), 'prompt shape');
        const k = steps[i].k, p = indep.momentum[k], nx = indep.momentum[k + 1];
        const up = nx[1] > p[1];
        t.ok(q.correct === (up ? 0 : 1), 'prompt truth (engine)');
        t.ok(q.correct === (steps[i + 1].state.move[1] > 0 ? 0 : 1), 'prompt matches the next step');
        const st = steps[i].state, mNew = 0.9 * st.m[1] + st.g[1];
        t.ok(q.because.includes(`= ${fmt(mNew)}`) && q.because.includes(`moves ${up ? 'up' : 'down'} by ${fmt(Math.abs(nx[1] - p[1]))}`), () => `because ${q.because}`);
        const carry = steps[i].arrows.find(a => a.label === 'carry'), push = steps[i].arrows.find(a => a.label === 'push');
        const cy = carry.to[1] - carry.from[1], py = push.to[1] - push.from[1];
        t.ok(cy * py < 0, 'arrows disagree on screen');
        t.ok((Math.abs(cy) > Math.abs(py)) === (Math.sign(cy) === (up ? 1 : -1)), 'the longer arrow wins');
        prompts.push({ ...q, seed, k, cy, py, lastMove: steps[i].state.move[1], y: st.p[1] });
    }
}
t.ok(turnedSame === SEEDS, `turned: SGD and momentum identical in ${turnedSame}/${SEEDS} tours`);
t.ok(turnedSlower === SEEDS, `turned: RMSProp and Adam slower in ${turnedSlower}/${SEEDS} tours`);
t.ok(rmsLeaves === SEEDS && othersStay === SEEDS, `RMSProp leaves the floor in ${rmsLeaves}/${SEEDS} tours; SGD, momentum and Adam stay in ${othersStay}`);

// ── 6. the turned-ravine study, rerun with the engine ──────────────────
const study = (() => {
    const rng = createRng(2026);
    const starts = Array.from({ length: 1000 }, () => [rng.pick([-1, 1]) * (2 + 0.7 * rng.next()), rng.pick([-1, 1]) * (0.4 + 0.8 * rng.next())]);
    const med = (a) => { const s = a.map(z => z ?? Infinity).sort((p, q) => p - q); return s[Math.floor((s.length - 1) / 2)]; };
    const res = {};
    const sameBy = starts.map(() => true);
    let nulls = 0;
    for (const k of KEYS) {
        const aL = starts.map(s => engineRun(k, m.DEFAULTS[k], s, 1200, 'aligned').map(fA));
        const a = aL.map(reachBrute);
        const b = starts.map(s => reachBrute(engineRun(k, m.DEFAULTS[k], m.turn(s), 650, 'turned').map(fT)));
        res[k] = [med(a), med(b)];
        nulls += a.filter(z => z === null).length + b.filter(z => z === null).length;
        if (k === 'sgd' || k === 'momentum') a.forEach((z, i) => { if (z !== b[i]) sameBy[i] = false; });
        // staying on the aligned floor through step 1,200
        const lv = aL.map((L, i) => leaveBrute(L, a[i])).filter(z => z !== null);
        res[`${k}Leaves`] = lv.length;
        if (k === 'rmsprop') { res.rmspropMedian = med(lv); res.rmspropRange = [Math.min(...lv), Math.max(...lv)]; }
    }
    res.nulls = nulls;
    res.sameSteps = sameBy.filter(Boolean).length;
    let best = { lr: null, med: Infinity };
    for (let i = 0; i <= 98; i++) {
        const lr = Math.round((0.1 + 0.05 * i) * 100) / 100;
        const b = starts.map(s => reachBrute(engineRun('adam', { ...m.DEFAULTS.adam, lr }, m.turn(s), 650, 'turned').map(fT)));
        const md = med(b);
        if (md < best.med) best = { lr, med: md };
    }
    res.best = best;
    // Adam run on to 20,000 steps
    const al = starts.map(s => { const L = engineRun('adam', m.DEFAULTS.adam, s, 20000, 'aligned').map(fA); return leaveBrute(L, reachBrute(L)); }).filter(z => z !== null);
    res.adamLong = { n: al.length, median: med(al), range: [Math.min(...al), Math.max(...al)] };
    return res;
})();
const TS = m.TURN_STUDY;
t.ok(TS.n === 1000 && JSON.stringify([TS.sgd, TS.momentum, TS.rmsprop, TS.adam]) === JSON.stringify([study.sgd, study.momentum, study.rmsprop, study.adam]), () => `study medians ${JSON.stringify(study)}`);
t.ok(study.nulls === 0, `every study run reaches the floor (${study.nulls} do not)`);
t.ok(TS.sameSteps === study.sameSteps && study.sameSteps === 1000, () => `study same ${study.sameSteps}`);
t.ok(TS.adamBestLr === study.best.lr && TS.adamBest === study.best.med && study.best.med > study.momentum[1], () => `adam best ${JSON.stringify(study.best)}`);
const SST = m.STAY_STUDY;
t.ok(SST.n === 1000 && SST.rmsprop === study.rmspropLeaves && SST.rmspropMedian === study.rmspropMedian && JSON.stringify(SST.rmspropRange) === JSON.stringify(study.rmspropRange), () => `stay study rmsprop ${JSON.stringify(study)}`);
t.ok(SST.othersBy1200 === study.sgdLeaves + study.momentumLeaves + study.adamLeaves && SST.othersBy1200 === 0, 'SGD, momentum and Adam stay to 1,200');
t.ok(SST.adamBy === 20000 && SST.adam === study.adamLong.n && SST.adamMedian === study.adamLong.median && JSON.stringify(SST.adamRange) === JSON.stringify(study.adamLong.range), () => `stay study adam ${JSON.stringify(study.adamLong)}`);
t.ok(src.includes('(median steps to reach the floor)') && !src.includes('rmspropStuck'), 'misconception card wording');

// ── 7. the PyTorch snippet ─────────────────────────────────────────────
{
    const code = src.match(/const codeExample = `([\s\S]*?)`;/)[1];
    const expected = code.split('\n').filter(l => /^print/.test(l)).map(l => l.split('#')[1].split('->')[0]).join(' ').replace(/\s+/g, ' ').trim();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'opt-code-'));
    fs.writeFileSync(path.join(tmp, 'snippet.py'), code);
    const got = execFileSync('python', ['-I', path.join(tmp, 'snippet.py')], { encoding: 'utf8' }).replace(/\s+/g, ' ').trim();
    fs.rmSync(tmp, { recursive: true, force: true });
    t.ok(got === expected, () => `snippet\n${got}\nvs\n${expected}`);
    // the snippet's numbers are the page's own first steps from the default start
    const T = m.tourOf(m.DEFAULT_SEED);
    t.ok(T.start[0] === -2.6 && T.start[1] === 1.1 && code.includes('torch.tensor([-2.6, 1.1]'), 'snippet start = default tour start');
    const want = [['sgd', 1], ['momentum', 2], ['rmsprop', 1], ['adam', 1]].map(([k, n]) => T.traces[k][n].p.map(v => v.toFixed(4)));
    const printed = [...got.matchAll(/tensor\(\[\s*([-\d.]+),\s*([-\d.]+)\]\)/g)].map(x => [x[1], x[2]]);
    t.ok(JSON.stringify(printed) === JSON.stringify(want), () => `snippet vs page ${JSON.stringify(printed)} ${JSON.stringify(want)}`);
    t.ok(T.askAt === 2, 'default tour asks at the first overshoot');
}

// ── report ─────────────────────────────────────────────────────────────
const rep = balance(prompts, {
    'follow the velocity': q => (q.cy > 0 ? 0 : 1),
    'follow the slope': q => (q.py > 0 ? 0 : 1),
    'keep the last move': q => (q.lastMove > 0 ? 0 : 1),
    'reverse the last move': q => (q.lastMove > 0 ? 1 : 0),
    'head for the floor': q => (q.y < 0 ? 0 : 1),
    'away from the floor': q => (q.y < 0 ? 1 : 0),
});
t.ok(Math.abs(rep.best - rep.chance) <= 10 && Math.abs(rep.bestLabel - rep.chance) <= 10, `balance ${rep.text}`);
t.ok(!/ (6[1-9]|[7-9]\d)\.\d%/.test(rep.text.split('(chance')[1]) && !/ ([0-3]\d)\.\d%/.test(rep.text.split('(chance')[1]), `strategies ${rep.text}`);
const byK = {};
for (const q of prompts) byK[q.k] = (byK[q.k] ?? 0) + 1;
console.log('prompts:', rep.text);
console.log('asked at step', JSON.stringify(byK), `${(prompts.length / SEEDS).toFixed(2)} per tour; race: per-coordinate methods first in ${edgeTours}/${SEEDS} tours`);
console.log('study:', JSON.stringify(study));
const es = [...effs].sort((a, b) => a - b);
console.log(`RMSProp η/√v across y before leaving: min ${es[0].toFixed(3)}, median ${es[Math.floor(es.length / 2)].toFixed(3)}, max ${es[es.length - 1].toFixed(3)}`);
const lag = crosses.map(c => c[1]).sort((a, b) => a - b), ys = crosses.map(c => c[2]).sort((a, b) => a - b);
console.log(`passes 0.5 at steps ${Math.min(...crosses.map(c => c[0]))}–${Math.max(...crosses.map(c => c[0]))}; loss shows it ${lag[0]}–${lag[lag.length - 1]} steps later (median ${lag[Math.floor(lag.length / 2)]}); |y| then at most ${ys[ys.length - 1].toExponential(1)}`);
t.done();
