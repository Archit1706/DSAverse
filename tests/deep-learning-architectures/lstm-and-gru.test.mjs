// LSTM and GRU: the shipped file's measured accuracy recomputed, parameter
// counts, every step's numbers against an independent float64 LSTM and GRU,
// the sensitivity bars against finite differences, the memory-unit and gate
// claims, the length and decay claims, and the predict prompts (value against
// ground truth and the next step, strategy rates over many sequences).
import fs from 'node:fs';
import path from 'node:path';
import { root, href, slicePage, iconsIn, checker, tally } from '../lib/harness.mjs';

const page = 'app/deep-learning-architectures/lstm-and-gru/page.js';
const P = await slicePage(page, {
    imports: [
        `import { runSequence, backward, zeroGrads, paramCount, unpackRecurrent } from ${href('lib/ml/recurrent.js')};`,
        `import { holdExample, holdAccuracy, loadRecurrentFile, HOLD_LEAD } from ${href('lib/ml/sequenceTasks.js')};`,
        `import { rankedChoices, slotOf } from ${href('lib/ml/predictChoices.js')};`,
        `import { createRng } from ${href('lib/random.js')};`,
    ],
    icons: iconsIn(page),
    exports: ['generateSteps', 'predictFor', 'formulaFor', 'analyse', 'memoryUnit', 'sensitivity', 'leakOf', 'studyOf', 'PRESETS', 'ACTS', 'presetExample', 'T_TOUR', 'LENGTHS', 'num', 'PROMPT_SALT'],
});
const R = await import(JSON.parse(href('lib/ml/recurrent.js')));
const S = await import(JSON.parse(href('lib/ml/sequenceTasks.js')));
const { createRng } = await import(JSON.parse(href('lib/random.js')));
const T = checker('lstm-and-gru');
const { ok, close, clean } = T;

const raw = JSON.parse(fs.readFileSync(path.join(root, 'public/models/recurrent/hold.json'), 'utf8'));
const file = { ...raw, nets: Object.fromEntries(Object.entries(raw.models).map(([k, m]) => [k, R.unpackRecurrent(m)])) };
const { nets } = file;

/* ── independent forward passes, straight from the equations ── */
const sig = (v) => 1 / (1 + Math.exp(-v));
const lin = (p, g, h, x, k, H, I) => {
    let s = p[`b${g}`][k];
    for (let j = 0; j < H; j++) s += p[`W${g}`][k * H + j] * h[j];
    for (let j = 0; j < I; j++) s += p[`U${g}`][k * I + j] * x[j];
    return s;
};
function refRun(net, xs, clamp = {}) {
    const { kind, H, I, p } = net;
    let h = Array(H).fill(0), c = Array(H).fill(0);
    const out = [];
    for (const x of xs) {
        const rec = { hPrev: h.slice(), cPrev: c.slice() };
        if (kind === 'rnn') {
            h = h.map((_, k) => Math.tanh(lin(p, '', rec.hPrev, x, k, H, I)));
        } else if (kind === 'lstm') {
            const gate = (g) => rec.hPrev.map((_, k) => clamp[g] ?? sig(lin(p, g, rec.hPrev, x, k, H, I)));
            rec.f = gate('f'); rec.i = gate('i'); rec.o = gate('o');
            rec.g = rec.hPrev.map((_, k) => Math.tanh(lin(p, 'g', rec.hPrev, x, k, H, I)));
            c = rec.f.map((f, k) => f * rec.cPrev[k] + rec.i[k] * rec.g[k]);
            h = c.map((v, k) => rec.o[k] * Math.tanh(v));
        } else {
            rec.z = rec.hPrev.map((_, k) => clamp.z ?? sig(lin(p, 'z', rec.hPrev, x, k, H, I)));
            rec.r = rec.hPrev.map((_, k) => sig(lin(p, 'r', rec.hPrev, x, k, H, I)));
            rec.n = rec.hPrev.map((_, k) => {
                let m = 0;
                for (let j = 0; j < H; j++) m += p.Wn[k * H + j] * rec.hPrev[j];
                let u = p.bn[k];
                for (let j = 0; j < I; j++) u += p.Un[k * I + j] * x[j];
                return Math.tanh(u + rec.r[k] * m);
            });
            h = rec.n.map((n, k) => (1 - rec.z[k]) * n + rec.z[k] * rec.hPrev[k]);
        }
        rec.h = h.slice(); rec.c = c.slice();
        rec.y = p.c[0] + h.reduce((a, v, k) => a + p.V[k] * v, 0);
        out.push(rec);
    }
    return out;
}

/* ── the file: parameter counts and every measured number ── */
ok(R.paramCount(nets.rnn) === 33 && R.paramCount(nets.lstm) === 117 && R.paramCount(nets.gru) === 89, `parameter counts ${['rnn', 'lstm', 'gru'].map(k => R.paramCount(nets[k]))}`);
const readme = fs.readFileSync(path.join(root, 'public/models/recurrent/README.md'), 'utf8');
ok(readme.includes('RNN 33') && readme.includes('GRU 89') && readme.includes('LSTM 117'), 'README states the parameter counts');
ok(nets.lstm.H === 4 && nets.gru.H === 4 && nets.rnn.H === 4 && nets.lstm.I === 2, '4 hidden units, 2 inputs');
const t0 = performance.now();
for (const kind of ['rnn', 'lstm', 'gru']) {
    const st = P.studyOf(file, kind);
    ok(st && st.seed === file.models[kind].seed, `${kind} shipped seed in the study`);
    for (const L of P.LENGTHS) {
        const got = S.holdAccuracy(nets[kind], L).within;
        ok(got === st.within[L], `${kind} within@${L}: file ${st.within[L]} vs recomputed ${got}`);
    }
    ok(S.holdAccuracy(nets[kind], 80, { seed: 7 }).within === st.validation80, `${kind} validation`);
    ok(file.seedStudy[kind].every(s => s.validation80 <= st.validation80), `${kind} shipped seed has the best validation`);
    ok(file.seedStudy[kind].length === 4, `${kind} four seeds`);
}
console.log(`accuracy recomputed in ${(performance.now() - t0).toFixed(0)} ms`);
// an independent accuracy count for the shipped LSTM at 30 and 160
for (const L of [30, 160]) {
    const rng = createRng(99);
    let w = 0;
    for (let e = 0; e < 300; e++) { const ex = S.holdExample(rng, L); const r = refRun(nets.lstm, ex.xs); if (Math.abs(r[L - 1].y - ex.answer) < 0.1) w++; }
    ok(w / 300 === P.studyOf(file, 'lstm').within[L], `independent LSTM count at ${L}: ${w / 300}`);
}

/* ── the claims the text makes ── */
const st = { rnn: P.studyOf(file, 'rnn'), lstm: P.studyOf(file, 'lstm'), gru: P.studyOf(file, 'gru') };
ok(st.rnn.within[30] < 0.5, `RNN "only" ${st.rnn.within[30]} at 30`);
ok(st.lstm.within[30] > 0.9 && st.gru.within[30] > 0.9, 'gated networks hold at 30');
ok(st.lstm.within[160] >= 0.9 && st.gru.within[160] >= 0.9, 'gated networks "still hold" at 160');
ok(st.lstm.within[500] < 0.5 && st.gru.within[500] < 0.5 && st.lstm.within[1000] <= 0.1 && st.gru.within[1000] <= 0.1, 'longer, not forever');
ok(Math.abs(st.rnn.within[1000] - st.rnn.within[160]) <= 0.05, `RNN "barely moves" ${st.rnn.within[160]} → ${st.rnn.within[1000]}`);
const info = P.analyse(file);
{
    const rng = createRng(99);
    let g = 0;
    for (let e = 0; e < 300; e++) if (Math.abs(S.holdExample(rng, 10).answer) < 0.1) g++;
    ok(info.guess === g / 300 && info.guess > 0.05 && info.guess < 0.15, `guess-0 baseline ${info.guess}`);
}
// memory units: recomputed independently over the same 200 sequences
for (const kind of ['lstm', 'gru']) {
    const mem = info[`${kind}Mem`];
    const rng = createRng(5);
    const exs = Array.from({ length: 200 }, () => S.holdExample(rng, P.T_TOUR));
    const runs = exs.map(ex => refRun(nets[kind], ex.xs));
    const key = kind === 'lstm' ? 'c' : 'h';
    const ans = exs.map(e => e.answer);
    const corr = (a, b) => {
        const n = a.length, ma = a.reduce((x, y) => x + y) / n, mb = b.reduce((x, y) => x + y) / n;
        let sab = 0, sa = 0, sb = 0;
        for (let i = 0; i < n; i++) { sab += (a[i] - ma) * (b[i] - mb); sa += (a[i] - ma) ** 2; sb += (b[i] - mb) ** 2; }
        return sab / Math.sqrt(sa * sb);
    };
    const cs = [0, 1, 2, 3].map(k => corr(runs.map(r => r[P.T_TOUR - 1][key][k]), ans));
    const best = cs.map(Math.abs).indexOf(Math.max(...cs.map(Math.abs)));
    ok(best === mem.k && close(cs[best], mem.corr, 1e-9), `${kind} memory unit ${mem.k} (${cs.map(c => c.toFixed(3))})`);
    ok(Math.abs(mem.corr) > 0.99, `${kind} memory unit tracks the value: ${mem.corr}`);
    ok(JSON.stringify(mem.others) === JSON.stringify([0, 1, 2, 3].filter(j => j !== best && Math.abs(cs[j]) > 0.95)), `${kind} other units ${mem.others}`);
    // the straight-line fit, by least squares on the normal equations
    {
        const x = runs.map(r => r[P.T_TOUR - 1][key][best]);
        let n = 0, sa = 0, sx = 0, saa = 0, sax = 0;
        ans.forEach((a, i) => { n++; sa += a; sx += x[i]; saa += a * a; sax += a * x[i]; });
        const slope = (n * sax - sa * sx) / (n * saa - sa * sa), icpt = (sx - slope * sa) / n;
        ok(close(slope, mem.fit.slope, 1e-9) && close(icpt, mem.fit.intercept, 1e-9), `${kind} fit ${slope} ${icpt}`);
        const resid = Math.sqrt(x.reduce((a2, xi, i) => a2 + (xi - icpt - slope * ans[i]) ** 2, 0) / n);
        console.log(`${kind} unit ${best + 1}: ${key} ≈ ${icpt.toFixed(3)} + ${slope.toFixed(3)} × value, rms residual ${resid.toFixed(4)}`);
        ok(resid < 0.05, `${kind} the line is a good description (rms ${resid})`);
    }
    for (const g of kind === 'lstm' ? ['f', 'i', 'o'] : ['z', 'r']) {
        let at = 0, na = 0, af = 0, nf = 0, lg = 0;
        runs.forEach((r, e) => r.forEach((s, t) => {
            if (t === exs[e].marker) { at += s[g][mem.k]; na++; } else if (t > exs[e].marker) { af += s[g][mem.k]; lg += Math.log(s[g][mem.k]); nf++; }
        }));
        ok(close(at / na, mem.stats[g].at, 1e-9) && close(af / nf, mem.stats[g].after, 1e-9) && close(Math.exp(lg / nf), mem.stats[g].afterGeo, 1e-9), `${kind} ${g} stats`);
    }
    console.log(`${kind} memory unit ${mem.k + 1}: corr ${mem.corr.toFixed(3)}, others ${mem.others.map(j => j + 1)};${Object.entries(mem.stats).map(([g, v]) => `${g} at ${v.at.toFixed(3)} after ${v.after.toFixed(3)} geo ${v.afterGeo.toFixed(5)}`).join('; ')}`);
}
const ls = info.lstmMem.stats, gs = info.gruMem.stats;
ok(ls.f.at < 0.5 && ls.f.after > 0.95 && ls.i.at > 0.5 && ls.i.after < 0.05, '"open to write, then shut to hold"');
ok(ls.i.after < 0.01, 'input gate "a sliver"');
ok(gs.z.at < 0.5 && gs.z.after > 0.95, 'GRU z: write then hold');
ok(ls.f.afterGeo < 1 && ls.f.afterGeo > 0.99, 'forget gate "a hair below 1"');
// the shipped presets: the drift act opens on a visible miss, and the gated networks hold every preset
{
    const ex0 = P.presetExample(P.PRESETS[0]);
    const yT = (k, ex) => refRun(nets[k], ex.xs)[P.T_TOUR - 1].y;
    ok(Math.abs(yT('rnn', ex0) - ex0.answer) > 0.15, `first preset: RNN visibly off (${yT('rnn', ex0)} for ${ex0.answer})`);
    for (const pr of P.PRESETS) { const ex = P.presetExample(pr); ok(['lstm', 'gru'].every(k => Math.abs(yT(k, ex) - ex.answer) < 0.05), `${pr.label}: gated networks hold`); }
}

/* ── sensitivity against finite differences on the independent forward ── */
let worstSens = 0;
for (const [kind, clamp] of [['rnn', null], ['lstm', null], ['gru', null], ['lstm', { f: 0.9 }]]) {
    for (let pi = 0; pi < P.PRESETS.length; pi++) {
        const ex = P.presetExample(P.PRESETS[pi]);
        const sens = P.sensitivity(nets[kind], ex, clamp);
        const yT = (xs) => refRun(nets[kind], xs, clamp ?? {})[xs.length - 1].y;
        for (let t = 0; t < ex.xs.length; t += (clamp ? 3 : 1)) {
            const up = ex.xs.map((x, j) => (j === t ? [x[0] + 1e-5, x[1]] : x));
            const dn = ex.xs.map((x, j) => (j === t ? [x[0] - 1e-5, x[1]] : x));
            const fd = (yT(up) - yT(dn)) / 2e-5;
            worstSens = Math.max(worstSens, Math.abs(fd - sens[t]));
            ok(Math.abs(fd - sens[t]) < 1e-7, `${kind} ${JSON.stringify(clamp)} sens[${t}] ${sens[t]} vs ${fd}`);
        }
    }
}
console.log(`sensitivity vs finite differences: worst ${worstSens.toExponential(2)}`);
// the break: pinning f at 0.9 really does wreck the memory
const broken = S.holdAccuracy(nets.lstm, 30, { clamp: { f: 0.9 } }).within;
{
    const rng = createRng(99);
    let w = 0;
    for (let e = 0; e < 300; e++) { const ex = S.holdExample(rng, 30); const r = refRun(nets.lstm, ex.xs, { f: 0.9 }); if (Math.abs(r[29].y - ex.answer) < 0.1) w++; }
    ok(w / 300 === broken, `clamped accuracy independent ${w / 300} vs ${broken}`);
}
console.log(`forget gate pinned at 0.9: within 0.1 at 30 = ${broken}`);
ok(broken < 0.5 * st.lstm.within[30], 'the break is visible');
ok(Math.abs(broken - info.guess) < 0.05, `"about what always answering 0 scores": ${broken} vs ${info.guess}`);
{
    // the explore default (value −0.62, marker 0, seed 4, length 60): pinned, the answer is visibly off and barely depends on the value
    const ex = S.holdExample(createRng(4), 60, { marker: 0, value: -0.62 });
    const yPinned = refRun(nets.lstm, ex.xs, { f: 0.9 })[59].y, yOwn = refRun(nets.lstm, ex.xs)[59].y;
    const ps = P.sensitivity(nets.lstm, ex, { f: 0.9 })[0];
    console.log(`explore default: own gates ${yOwn.toFixed(3)}, pinned ${yPinned.toFixed(3)} for −0.62; pinned sensitivity ${ps.toFixed(4)}`);
    ok(Math.abs(yOwn + 0.62) < 0.1 && Math.abs(yPinned + 0.62) > 0.3 && Math.abs(ps) < 0.1, 'explore default shows the break');
}

/* ── the tours ── */
const shipped = P.PRESETS.length;
const allT = tally(), shipT = tally();
const rngP = createRng(2024);
for (let n = 0; n < 300; n++) P.PRESETS.push({ label: `x${n}`, seed: 1000 + n, marker: rngP.int(0, 2), value: Math.round((rngP.next() * 2 - 1) * 100) / 100 });
let promptCount = 0;
for (let pi = 0; pi < P.PRESETS.length; pi++) {
    const steps = P.generateSteps(file, info, pi);
    const ex = P.presetExample(P.PRESETS[pi]);
    if (pi < shipped) {
        ok(steps.every((s, n) => n === 0 || s.act >= steps[n - 1].act) && new Set(steps.map(s => s.act)).size === P.ACTS.length, 'acts in order');
        ok(steps.length === 16, `step count ${steps.length}`);
    }
    const truth = { lstm: refRun(nets.lstm, ex.xs), gru: refRun(nets.gru, ex.xs), rnn: refRun(nets.rnn, ex.xs) };
    let prevAnswer = null;
    for (let n = 0; n < steps.length; n++) {
        const s = steps[n];
        if (pi < shipped || n % 7 === 0) {
            ok(clean(s.explanation), () => `explanation ${pi} ${s.kind}: ${s.explanation}`);
            const tex = P.formulaFor(s);
            ok(clean(tex) && tex.length > 3, () => `tex ${s.kind}: ${tex}`);
        }
        if (pi < shipped) {
            if (s.outs) for (const k of ['rnn', 'lstm', 'gru']) ok(s.outs[k].every((y, t) => close(y, truth[k][t].y, 1e-12)), `${k} outputs match`);
            if (s.kind === 'lstmStep') {
                const r = truth.lstm[s.t], k = s.mk;
                ok(['f', 'i', 'g', 'o', 'cPrev', 'c', 'h'].every(f => close(s.cell[f], r[f][k], 1e-12)), 'lstm cell matches');
            }
            if (s.kind === 'gruStep') {
                const r = truth.gru[s.t], k = s.gk;
                ok(['z', 'r', 'n', 'hPrev', 'h'].every(f => close(s.gcell[f], r[f][k], 1e-12)), 'gru cell matches');
            }
            if (s.kind === 'leak') ok(P.leakOf(s.sens, ex.marker) > 0 && Number.isFinite(s.sens[ex.marker]), 'leak finite');
        }
        if (n + 1 >= steps.length) continue;
        const nx = steps[n + 1];
        const pr = P.predictFor(s, nx);
        const expect = (nx.kind === 'lstmStep' && nx.t === ex.marker) || nx.kind === 'gruStep';
        if (!expect) { ok(pr === null, `no prompt before ${nx.kind}`); continue; }
        promptCount++;
        ok(pr && pr.options.length === 4 && new Set(pr.options).size === 4, () => `options ${pr?.options}`);
        ok([pr.question, pr.because, ...pr.options].every(clean) && !/[+−-] [−-]/.test(pr.because), () => `clean prompt ${pr.question} ${pr.because}`);
        const isL = nx.kind === 'lstmStep';
        const r = isL ? truth.lstm[nx.t] : truth.gru[nx.t];
        const k = isL ? nx.mk : nx.gk;
        const want = isL ? r.f[k] * r.cPrev[k] + r.i[k] * r.g[k] : (1 - r.z[k]) * r.n[k] + r.z[k] * r.hPrev[k];
        ok(close(want, isL ? r.c[k] : r.h[k], 1e-12), 'ground truth is the next state');
        ok(pr.options[pr.correct] === P.num(want, 3), () => `answer ${pr.options[pr.correct]} vs ${want}`);
        ok(close(want, isL ? nx.cell.c : nx.gcell.h, 1e-12), 'answer matches the next step');
        ok(nx.explanation.includes(P.num(want)), 'revealed step shows the value');
        const nums = pr.options.map(o => Number(o.replace('−', '-')));
        ok(nums.every((x, j) => j === 0 || x > nums[j - 1]), 'ascending');
        ok(Math.abs(nums[pr.correct] - want) <= 0.0005 + 1e-12, 'label rounds the answer');
        const nearest = (target) => { const d = nums.map(x => Math.abs(x - target)); return d.indexOf(Math.min(...d)); };
        // the learner works from the three-decimal numbers in the question: that must land on the answer
        const r3 = (v) => Math.round(v * 1000) / 1000;
        const fromShown = isL ? r3(nx.cell.f) * r3(nx.cell.cPrev) + r3(nx.cell.i) * r3(nx.cell.g) : (1 - r3(nx.gcell.z)) * r3(nx.gcell.n) + r3(nx.gcell.z) * r3(nx.gcell.hPrev);
        ok(nearest(fromShown) === pr.correct, () => `computed from the shown numbers ${fromShown} vs ${pr.options}`);
        ok(pr.question.includes(P.num(isL ? nx.cell.g : nx.gcell.n, 3)) && pr.because.includes(`= ${P.num(want, 3)}.`), 'question and because quote the step');
        const cell = isL ? nx.cell : nx.gcell;
        const picks = {
            smallest: 0, largest: 3,
            closestToZero: nearest(0),
            closestToMean: nearest(nums.reduce((a, b) => a + b, 0) / 4),
            nearestPrevious: prevAnswer === null ? -1 : nearest(prevAnswer),
            closestToFlagged: nearest(ex.answer),
            closestToMinusFlagged: nearest(-ex.answer),
            closestToOld: nearest(isL ? cell.cPrev : cell.hPrev),
            closestToCandidate: nearest(isL ? cell.g : cell.n),
            closestToGateTimesCandidate: nearest(isL ? cell.i * cell.g : (1 - cell.z) * cell.n),
            closestToSumNoGates: nearest(isL ? cell.cPrev + cell.g : cell.n + cell.hPrev),
            signOfFlagged: ex.answer >= 0 ? 3 : 0,
            byNetwork: isL ? 1 : 2,
        };
        allT.add(pr.correct, picks);
        if (pi < shipped) shipT.add(pr.correct, picks);
        prevAnswer = want;
    }
}
const a = allT.report(`all prompts, ${P.PRESETS.length} sequences`);
const sh = shipT.report('prompts, shipped presets');
ok(promptCount === 2 * P.PRESETS.length, `two prompts per tour (${promptCount})`);
ok(a.best < 35, 'buttons within about ten points (all)');
// closestToGateTimesCandidate is partial arithmetic, not a guess: it reads two
// numbers and multiplies, skipping the old-state term — which on the flagged
// step is small because the gate has dropped the old contents (the lesson).
const ENGAGED = new Set(['closestToGateTimesCandidate']);
for (const [k, v] of Object.entries(a.strategies)) if (!ENGAGED.has(k)) ok(v < 36, `strategy ${k} ${v.toFixed(1)}%`);
console.log(`  exempt (partial arithmetic): ${[...ENGAGED].map(k => `${k} ${a.strategies[k].toFixed(1)}%`).join(', ')}`);
T.done(`${P.PRESETS.length} tours`);
