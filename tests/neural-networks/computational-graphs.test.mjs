// Computational Graphs: every value and gradient of 600 tours against closed-form calculus
// (never the page's helpers); every replay record against upstream × local and the running
// sum; the replay order against the graph's dependencies; the two broken replays against what
// they must produce; the prompts against independent truth and the next real step, with their
// balance; the reuse study rerun from scratch; the PyTorch snippet run for real.
import { loadPage, counter, clean, balance } from './_slice.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const root = process.argv[2];
const m = await loadPage(root, 'app/neural-networks/computational-graphs/page.js', {
    libs: { 'lib/random.js': ['createRng', 'randomSeed'], 'lib/ml/autograd.js': ['Value', 'val'] },
    exports: ['LAMBDA', 'H', 'record', 'lossOf', 'slopeOf', 'structure', 'GRAPH', 'ID', 'PARAMS', 'run', 'replay', 'num', 'numD',
        'TOUR_CANDIDATES', 'cellsOf', 'CELL_COUNTS', 'ASK', 'tourValues', 'tourAsks', 'DEFAULT_SEED', 'ACTS', 'generateSteps',
        'predictFor', 'formulaFor', 'REUSE_STUDY'],
});
const { createRng } = await import(`file:///${path.join(root, 'lib/random.js').replace(/\\/g, '/')}`);
const src = fs.readFileSync(path.join(root, 'app/neural-networks/computational-graphs/page.js'), 'utf8');
const t = counter('computational-graphs');
const near = (a, b, tol = 1e-12) => Math.abs(a - b) <= tol;
const LAM = 0.5;

// ── closed-form ground truth ───────────────────────────────────────────
function truth(p) {
    const m_ = p.w * p.x, z = m_ + p.b, e = z - p.y, L = e * e, s = p.w * p.w, R = LAM * s, J = L + R;
    const val = { w: p.w, x: p.x, b: p.b, y: p.y, m: m_, z, e, L, 'λ': LAM, s, R, J };
    const gL = { L: 1, e: 2 * e, z: 2 * e, y: -2 * e, m: 2 * e, b: 2 * e, w: 2 * e * p.x, x: 2 * e * p.w };
    const gJ = { ...gL, J: 1, R: 1, s: LAM, 'λ': s, w: 2 * e * p.x + 2 * LAM * p.w };
    // local derivative of each (parent, child) edge
    const local = { 'L>e': 2 * e, 'e>z': 1, 'e>y': -1, 'z>m': 1, 'z>b': 1, 'm>w': p.x, 'm>x': p.w, 'J>L': 1, 'J>R': 1, 'R>λ': s, 'R>s': LAM, 's>w': 2 * p.w };
    return { val, gL, gJ, local, e };
}
const LABELS = ['w', 'x', 'm', 'b', 'z', 'y', 'e', 'L', 'λ', 's', 'R', 'J'];

// ── 1. structure ───────────────────────────────────────────────────────
t.ok(m.LAMBDA === LAM && m.H === 1e-5, 'constants');
t.ok(JSON.stringify(m.GRAPH.J.nodes.map(n => n.label)) === JSON.stringify(LABELS), () => `J order ${m.GRAPH.J.nodes.map(n => n.label)}`);
t.ok(JSON.stringify(m.GRAPH.L.nodes.map(n => n.label)) === JSON.stringify(LABELS.slice(0, 8)), 'L order is J order prefix');
LABELS.forEach((l, i) => t.ok(m.ID[l] === i, `id ${l}`));
const edgeSet = (g) => new Set(g.edges.map(e => `${g.nodes[e.to].label}>${g.nodes[e.from].label}`));
const LE = ['m>w', 'm>x', 'z>m', 'z>b', 'e>z', 'e>y', 'L>e'], JE = [...LE, 's>w', 'R>λ', 'R>s', 'J>L', 'J>R'];
t.ok(edgeSet(m.GRAPH.L).size === 7 && LE.every(e => edgeSet(m.GRAPH.L).has(e)), 'L edges');
t.ok(edgeSet(m.GRAPH.J).size === 12 && JE.every(e => edgeSet(m.GRAPH.J).has(e)), 'J edges');
t.ok(m.PARAMS.size === 2 && m.PARAMS.has(0) && m.PARAMS.has(3), 'params are w and b');
t.ok(m.GRAPH.J.nodes.filter(n => n.leaf).map(n => n.label).join() === 'w,x,b,y,λ', 'leaves');
// w is the only value with two users once the penalty is on
const users = (g, label) => g.edges.filter(e => g.nodes[e.from].label === label).length;
t.ok(users(m.GRAPH.J, 'w') === 2 && LABELS.filter(l => l !== 'w' && l !== 'J').every(l => users(m.GRAPH.J, l) === 1), 'only w is used twice');

// ── 2. run(): values, the engine's gradients and records, the tape ─────
const rng0 = createRng(77);
for (let i = 0; i < 400; i++) {
    const p = { w: rng0.int(-20, 20) / 10, x: rng0.int(-20, 20) / 10, b: rng0.int(-20, 20) / 10, y: rng0.int(-20, 20) / 10 };
    const T = truth(p);
    for (const penalty of [false, true]) {
        const r = m.run(p, { penalty });
        const n = penalty ? 12 : 8, g = penalty ? T.gJ : T.gL;
        for (let k = 0; k < n; k++) {
            t.ok(near(r.values[k], T.val[LABELS[k]]), `value ${LABELS[k]}`);
            t.ok(near(r.grads[k], g[LABELS[k]] ?? 0, 1e-12), () => `grad ${LABELS[k]} ${r.grads[k]} vs ${g[LABELS[k]]}`);
        }
        // records: upstream × local = contribution; running totals; upstream is the parent's final gradient
        const seen = {};
        r.records.forEach(rec => {
            const key = `${LABELS[rec.from]}>${LABELS[rec.to]}`;
            t.ok(near(rec.local, T.local[key]), `local ${key}`);
            t.ok(near(rec.upstream, g[LABELS[rec.from]]), `upstream ${key}`);
            t.ok(near(rec.contribution, rec.upstream * rec.local), 'contribution');
            seen[rec.to] = (seen[rec.to] ?? 0) + rec.contribution;
            t.ok(near(rec.total, seen[rec.to]), 'running total');
        });
        t.ok(r.records.length === (penalty ? 12 : 7), 'record count');
        // newest first: a record is replayed only after every record that feeds its output
        r.records.forEach((rec, k) => {
            const later = r.records.slice(k + 1).some(q => q.to === rec.from);
            t.ok(!later, 'reverse topological order');
        });
        // tape rows in the order the lines ran, with the rule table's locals
        const rowLabels = r.rows.map(x => x.label).join();
        t.ok(rowLabels === (penalty ? 'm,z,e,L,s,R,J' : 'm,z,e,L'), `rows ${rowLabels}`);
        const RULES = { 'm>w': 'x', 'm>x': 'w', 'z>m': '1', 'z>b': '1', 'e>z': '1', 'e>y': '−1', 'L>e': '2e', 's>w': '2w', 'R>λ': 's', 'R>s': 'λ', 'J>L': '1', 'J>R': '1' };
        r.rows.forEach(row => {
            t.ok(near(row.value, T.val[row.label]), 'row value');
            row.locals.forEach(l => {
                const key = `${row.label}>${LABELS[l.child]}`;
                t.ok(l.rule === RULES[key] && near(l.value, T.local[key]) && l.name === `∂${row.label}/∂${LABELS[l.child]}`, `row local ${key}`);
            });
        });
        // the two broken replays, on the same records
        const { root: rt } = m.record(p, { penalty });
        const good = m.replay(rt);
        for (let k = 0; k < n; k++) t.ok(near(good[k], r.grads[k]), 'replay = engine');
        const over = m.replay(rt, { accumulate: false });
        for (let k = 0; k < n; k++) {
            const want = penalty && LABELS[k] === 'w' ? 2 * T.e * p.x : r.grads[k];
            t.ok(near(over[k], want), `overwrite ${LABELS[k]}`);
        }
        const old = m.replay(rt, { newestFirst: false });
        for (let k = 0; k < n; k++) {
            const want = penalty ? ({ J: 1, L: 1, R: 1 }[LABELS[k]] ?? 0) : ({ L: 1, e: 2 * T.e }[LABELS[k]] ?? 0);
            t.ok(near(old[k], want), `oldest first ${LABELS[k]}`);
        }
        // plain-arithmetic loss and its central difference
        t.ok(near(m.lossOf(p, penalty), penalty ? T.val.J : T.val.L), 'lossOf');
        for (const key of ['w', 'b', 'x', 'y']) t.ok(near(m.slopeOf(p, key, penalty), g[key], 1e-8), `slopeOf ${key}`);
    }
}

// ── 3. number formatting ───────────────────────────────────────────────
for (const [v, s] of [[1.5, '1.5'], [-0.55, '−0.55'], [0.3025, '0.3025'], [2, '2'], [-0.00004, '0'], [10, '10'], [1.2000000000000002, '1.2'], [-1.1, '−1.1']]) t.ok(m.num(v) === s, `num ${v} → ${m.num(v)}`);
t.ok(m.numD(0.0055, 6) === '0.0055' && m.numD(-0.000025, 6) === '−0.000025', 'numD');

// ── 4. candidates and ask probabilities, recomputed ────────────────────
t.ok(m.TOUR_CANDIDATES.length === 2000, 'candidate count');
const counts = { w: {}, x: {}, J: {} };
const bit = (v) => (v > 0 ? 1 : 0);
for (const p of m.TOUR_CANDIDATES) {
    for (const k of ['w', 'x', 'b', 'y']) t.ok(Number.isInteger(Math.round(p[k] * 10)) && near(p[k] * 10, Math.round(p[k] * 10), 1e-9) && Math.abs(p[k]) <= 2, 'one decimal in range');
    const e = p.w * p.x + p.b - p.y, data = 2 * e * p.x, pen = 2 * LAM * p.w;
    t.ok(Math.abs(p.w) >= 0.3 && Math.abs(p.x) >= 0.3 && Math.abs(e) >= 0.2 && Math.abs(e) <= 1.5, 'candidate bounds');
    t.ok(Math.abs(data + pen) >= 0.1 && Math.abs(Math.abs(data) - Math.abs(pen)) >= 0.1, 'sum clear of 0 and of a tie');
    const c = { w: `${bit(e)}${bit(p.x)}${bit(p.w)}`, x: `${bit(e)}${bit(p.w)}${bit(p.x)}`, J: bit(data) === bit(pen) ? null : `${bit(data + pen)}${bit(Math.abs(data) > Math.abs(pen))}` };
    t.ok(JSON.stringify(c) === JSON.stringify(m.cellsOf(p)), 'cells');
    for (const k of ['w', 'x', 'J']) if (c[k] !== null) counts[k][c[k]] = (counts[k][c[k]] ?? 0) + 1;
}
for (const k of ['w', 'x', 'J']) {
    t.ok(JSON.stringify(counts[k]) === JSON.stringify(m.CELL_COUNTS[k]), `cell counts ${k}`);
    const least = Math.min(...Object.values(counts[k]));
    t.ok(Object.entries(counts[k]).every(([cell, n]) => near(m.ASK[k][cell], least / n)), `ask ${k}`);
    t.ok(Object.keys(counts[k]).length === (k === 'J' ? 4 : 8), `every ${k} cell occurs`);
}

// ── 5. 600 tours ───────────────────────────────────────────────────────
const SEEDS = 600;
const prompts = [];
const texBalanced = (s) => { let d = 0; for (const ch of s.replace(/\\[{}]/g, '')) { if (ch === '{') d++; if (ch === '}') d--; if (d < 0) return false; } return d === 0; };
for (let seed = 1; seed <= SEEDS; seed++) {
    const steps = m.generateSteps(seed);
    const p = m.tourValues(seed), T = truth(p), asks = m.tourAsks(seed, p);
    t.ok(steps.length === 25, () => `seed ${seed}: ${steps.length} steps`);
    t.ok(JSON.stringify(steps.map(s => s.act)) === JSON.stringify([1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 4, 5]), 'act layout');
    steps.forEach((s, i) => {
        t.ok(clean(s.explanation) && s.explanation.length > 40, () => `seed ${seed} step ${i}: ${s.explanation}`);
        const f = m.formulaFor(s);
        t.ok(clean(f) && f.length > 5 && texBalanced(f), () => `formula ${seed}/${i}: ${f}`);
        t.ok(s.actName === m.ACTS[s.act - 1].label, 'act name');
        const G = s.graph === 'J' ? T.gJ : T.gL;
        // every value shown is the true value; every gradient shown is either final or a running sum that is still short
        for (const [k, v] of Object.entries(s.data)) t.ok(near(v, T.val[LABELS[k]]), `shown value ${LABELS[k]}`);
        for (const [k, g] of Object.entries(s.grad)) {
            const label = LABELS[k];
            const partial = s.graph === 'J' && label === 'w' && s.kind !== 'check' && s.kind !== 'rules' && near(g, 2 * LAM * p.w);
            t.ok(near(g, G[label]) || partial, () => `shown grad ${label} ${g} vs ${G[label]} (seed ${seed} step ${i})`);
        }
        // tape rows shown are the recorded ones, in order
        t.ok(s.rows.every((r, k) => r.label === ['m', 'z', 'e', 'L', 's', 'R', 'J'][k]), 'rows in order');
    });
    // act 1 grows the tape one row per step
    [0, 1, 2, 3, 4].forEach(i => t.ok(steps[i].rows.length === i && (i === 0 || steps[i].tapeActive === i - 1), 'tape grows'));
    // replay steps: upstream × local, the right row and local highlighted, the shown gradient is the running total
    steps.filter(s => s.kind === 'replay').forEach(s => {
        const r = s.rec, key = `${r.parent}>${r.child}`;
        const G = s.graph === 'J' ? T.gJ : T.gL;
        t.ok(near(r.local, T.local[key]) && near(r.upstream, G[r.parent]) && near(r.contribution, r.upstream * r.local), `replay ${key}`);
        t.ok(near(r.total, (r.before ?? 0) + r.contribution) && near(s.grad[m.ID[r.child]], r.total), 'total shown');
        t.ok(s.rows[s.tapeActive].label === r.parent && s.rows[s.tapeActive].locals[s.tapeLocal].child === m.ID[r.child], 'tape highlight');
        t.ok(s.activeEdge.from === m.ID[r.child] && s.activeEdge.to === m.ID[r.parent], 'active edge');
        t.ok(s.explanation.includes(m.num(r.contribution)), 'explanation quotes the contribution');
    });
    // act 2 replays the 7 records in the engine's order
    t.ok(steps.slice(6, 13).map(s => `${s.rec.parent}>${s.rec.child}`).join() === 'L>e,e>z,e>y,z>m,z>b,m>w,m>x', 'act 2 order');
    // act 4: w first gets the penalty path, then the data path is added
    const w1 = steps.find(s => s.kind === 'replay' && s.graph === 'J' && s.rec.child === 'w' && s.rec.before === undefined);
    const w2 = steps.find(s => s.kind === 'replay' && s.graph === 'J' && s.rec.child === 'w' && s.rec.before !== undefined);
    t.ok(w1 && w2 && near(w1.rec.total, 2 * LAM * p.w) && near(w2.rec.before, 2 * LAM * p.w) && near(w2.rec.contribution, 2 * T.e * p.x) && near(w2.rec.total, T.gJ.w), 'w gets both paths');
    // act 3 numbers: the path product and the nudge identity L(w+h) − L(w) = 2ex·h + x²h²
    const path = steps.find(s => s.kind === 'path'), nudge = steps.find(s => s.kind === 'nudge');
    t.ok(near(path.gw, 2 * T.e * p.x) && path.explanation.includes(m.num(2 * T.e * p.x)), 'path');
    t.ok(near(nudge.L1 - nudge.L0, 0.01 * 2 * T.e * p.x + 0.0001 * p.x * p.x, 1e-12), 'nudge identity');
    t.ok(nudge.explanation.includes(m.numD(0.0001 * p.x * p.x, 6)) && nudge.explanation.includes(T.e * p.x < 0 ? 'go up' : 'go down'), 'nudge text');
    // the finite-difference check step
    const chk = steps.find(s => s.kind === 'check');
    t.ok(Math.abs(chk.fd - T.gJ.w) < 1e-8 && chk.explanation.includes(chk.fd.toFixed(6).replace('-', '−')), 'check step');
    const flips = bit(2 * T.e * p.x) !== bit(T.gJ.w);
    t.ok(chk.explanation.includes('wrong sign') === flips, 'wrong-sign remark only when it is');
    t.ok(chk.explanation.includes(m.num(Math.abs(2 * LAM * p.w))) && chk.explanation.includes(m.num(Math.abs(2 * T.e * p.x))), 'off-by amounts');
    // the record steps quote the right numbers
    t.ok(steps[1].explanation.includes(`= ${m.num(T.val.m)}`) && steps[4].explanation.includes(`2e = ${m.num(2 * T.e)}`), 'record text');
    // prompts
    for (let i = 0; i + 1 < steps.length; i++) {
        const q = m.predictFor(steps[i], steps[i + 1]);
        const nx = steps[i + 1];
        if (!q) { t.ok(!nx.ask || !nx.rec, 'no prompt unless asked'); continue; }
        t.ok(q.options.length === 2 && new Set(q.options).size === 2 && [q.question, q.because, ...q.options].every(clean), 'prompt strings');
        const key = nx.promptKey;
        t.ok(['w', 'x', 'J'].includes(key) && asks[key] === true, 'asked by tourAsks');
        const truthSign = { w: bit(2 * T.e * p.x), x: bit(2 * T.e * p.w), J: bit(T.gJ.w) }[key];
        t.ok(q.correct === (truthSign ? 0 : 1), `prompt ${key} vs truth`);
        t.ok(q.correct === (nx.rec.total > 0 ? 0 : 1) && nx.rec.child === (key === 'x' ? 'x' : 'w'), 'prompt vs next step');
        // the question is answerable from the screen: upstream on m's box, the local is an input's value
        t.ok(near(steps[i].grad[m.ID.m], nx.rec.upstream) && near(nx.rec.local, key === 'x' ? p.w : p.x), 'answerable');
        if (key === 'J') {
            t.ok(bit(2 * T.e * p.x) !== bit(2 * LAM * p.w), 'J only when the paths disagree');
            t.ok(near(steps[i].grad[m.ID.w], 2 * LAM * p.w), 'partial on screen');
        }
        prompts.push({ ...q, seed, key, up: nx.rec.upstream, local: nx.rec.local, before: nx.rec.before, contribution: nx.rec.contribution, own: key === 'x' ? p.x : p.w });
    }
}

// ── 6. the reuse study, from scratch ───────────────────────────────────
{
    const rng = createRng(2026);
    const n = 1000, misses = [];
    let worst = 0, flips = 0;
    for (let i = 0; i < n; i++) {
        const p = { w: rng.next() * 4 - 2, x: rng.next() * 4 - 2, b: rng.next() * 4 - 2, y: rng.next() * 4 - 2 };
        const T = truth(p);
        const J = (q) => (q.w * q.x + q.b - q.y) ** 2 + LAM * q.w ** 2;
        const fd = (J({ ...p, w: p.w + 1e-5 }) - J({ ...p, w: p.w - 1e-5 })) / 2e-5;
        worst = Math.max(worst, Math.abs(T.gJ.w - fd));
        const last = 2 * T.e * p.x;
        misses.push(Math.abs(last - fd) / Math.abs(fd));
        if (bit(last) !== bit(fd)) flips++;
    }
    misses.sort((a, b) => a - b);
    const S = m.REUSE_STUDY;
    t.ok(S.n === n && S.worst < 1e-6 && Math.abs(S.worst - worst) < 1e-12, `study worst ${S.worst} vs ${worst}`);
    t.ok(near(S.medianMiss, misses[n / 2]) && S.flips === flips, `study ${S.medianMiss} ${S.flips} vs ${misses[n / 2]} ${flips}`);
    t.ok(src.includes('{Math.round(REUSE_STUDY.medianMiss * 100)}%') && src.includes('{REUSE_STUDY.flips} times'), 'misconception text uses the study');
    console.log(`reuse study: worst gap ${worst.toExponential(1)}, overwrite median miss ${(misses[n / 2] * 100).toFixed(1)}%, wrong sign ${flips}/${n}`);
}

// ── 7. the PyTorch snippet ─────────────────────────────────────────────
{
    const code = src.match(/const codeExample = `([\s\S]*?)`;/)[1];
    const expected = code.split('\n').filter(l => /^print/.test(l)).map(l => l.split('#')[1].split('->')[0]).join(' ').replace(/\s+/g, ' ').trim();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-code-'));
    fs.writeFileSync(path.join(tmp, 'snippet.py'), code);
    const got = execFileSync('python', ['-I', path.join(tmp, 'snippet.py')], { encoding: 'utf8' }).replace(/\s+/g, ' ').trim();
    fs.rmSync(tmp, { recursive: true, force: true });
    t.ok(got === expected, () => `snippet\n${got}\nvs\n${expected}`);
    const d = m.tourValues(m.DEFAULT_SEED), T = truth(d);
    t.ok(JSON.stringify(d) === JSON.stringify({ w: 1.1, x: 0.5, b: 0.6, y: 1.7 }), `default tour ${JSON.stringify(d)}`);
    t.ok(code.includes('torch.tensor(1.1, requires_grad=True)') && code.includes('torch.tensor(0.6, requires_grad=True)') && code.includes('torch.tensor(0.5), torch.tensor(1.7)'), 'snippet values');
    t.ok(code.includes(`tensor(${(2 * T.e * d.x).toFixed(4)})`) && code.includes(`tensor(${T.gJ.w.toFixed(4)})`) && code.includes(`tensor(${(2 * T.gJ.w).toFixed(4)})`), 'snippet numbers are the page\'s');
    const da = m.tourAsks(m.DEFAULT_SEED, d);
    t.ok(da.w && da.x && da.J && bit(2 * T.e * d.x) !== bit(T.gJ.w), 'default tour asks all three and flips');
}

// ── report ─────────────────────────────────────────────────────────────
const lastBy = new Map();
const all = balance(prompts, { 'same as the last answer': q => { const l = lastBy.get(q.seed); lastBy.set(q.seed, q.correct); return l ?? 0; } });
const S = prompts.filter(q => q.key !== 'J'), Jp = prompts.filter(q => q.key === 'J');
const sRep = balance(S, { 'upstream sign': q => (q.up > 0 ? 0 : 1), 'other input sign': q => (q.local > 0 ? 0 : 1), 'own value sign': q => (q.own > 0 ? 0 : 1) });
const jRep = balance(Jp, { 'data path sign (overwrite)': q => (q.contribution > 0 ? 0 : 1), 'penalty sign': q => (q.before > 0 ? 0 : 1) });
for (const r of [all, sRep, jRep]) {
    t.ok(Math.abs(r.best - r.chance) <= 10 && Math.abs(r.bestLabel - r.chance) <= 10, `balance ${r.text}`);
    t.ok(!/ (6[1-9]|[7-9]\d)\.\d%/.test(r.text.split('(chance')[1]) && !/ ([0-3]\d)\.\d%/.test(r.text.split('(chance')[1]), `strategies ${r.text}`);
}
console.log('all:', all.text);
console.log('sign prompts:', sRep.text);
console.log('sum prompts:', jRep.text);
console.log(`${(prompts.length / SEEDS).toFixed(2)} prompts per tour`);
t.done();
