import { loadPage, rng, randInt, pick, makeChecker, scanStrings, checkPrompt } from './load-page.mjs';

const P = loadPage('app/database-systems/relational-algebra/page.js', ['generateSteps', 'predictFor', 'EXPRESSIONS', 'BASE', 'randomDb']);
const c = makeChecker('relational-algebra');

/* Independent evaluator: relations as { attrs, rows } with rows kept as a set
   of objects. Written separately from the page, by the textbook definitions. */
const key = (attrs, o) => JSON.stringify(attrs.map(a => o[a]));
function setOf(attrs, objs) { const m = new Map(); for (const o of objs) m.set(key(attrs, o), o); return { attrs, rows: [...m.values()] }; }
const cmp = (p, v) => ({ '>': v > p.value, '<': v < p.value, '>=': v >= p.value, '=': v === p.value })[p.cmp];
function evalTree(n, db) {
    if (n.op === 'rel') return setOf(db[n.name].attrs, db[n.name].rows.map(r => Object.fromEntries(db[n.name].attrs.map((a, i) => [a, r[i]]))));
    if (n.op === 'select') { const x = evalTree(n.child, db); return setOf(x.attrs, x.rows.filter(o => cmp(n.pred, o[n.pred.attr]))); }
    if (n.op === 'project') { const x = evalTree(n.child, db); return setOf(n.attrs, x.rows.map(o => Object.fromEntries(n.attrs.map(a => [a, o[a]])))); }
    if (n.op === 'rename') { const x = evalTree(n.child, db); const attrs = x.attrs.map(a => (a === n.from ? n.to : a)); return setOf(attrs, x.rows.map(o => Object.fromEntries(x.attrs.map(a => [a === n.from ? n.to : a, o[a]])))); }
    const L = evalTree(n.left, db), R = evalTree(n.right, db);
    if (n.op === 'join') {
        const common = L.attrs.filter(a => R.attrs.includes(a));
        const attrs = [...L.attrs, ...R.attrs.filter(a => !common.includes(a))];
        return setOf(attrs, L.rows.flatMap(l => R.rows.filter(r => common.every(a => l[a] === r[a])).map(r => ({ ...r, ...l }))));
    }
    const inR = (o) => R.rows.some(r => L.attrs.every(a => r[a] === o[a]));
    if (n.op === 'union') return setOf(L.attrs, [...L.rows, ...R.rows]);
    return setOf(L.attrs, L.rows.filter(o => !inR(o)));
}
const asSet = (rel) => new Set(rel.rows.map(r => (Array.isArray(r) ? JSON.stringify(r) : key(rel.attrs, r))));
const sameRel = (page, ref) => {
    if (JSON.stringify(page.attrs) !== JSON.stringify(ref.attrs)) return false;
    const a = asSet(page), b = asSet(ref);
    return a.size === b.size && page.rows.length === a.size && [...a].every(x => b.has(x));
};

/* Random well-typed trees over Employee and Dept. */
const schemaOf = (n, db) => evalTree(n, db).attrs;
function randomTree(r, db, depth = 0) {
    const leaf = { op: 'rel', name: pick(r, ['Employee', 'Dept']) };
    if (depth > 2 || r() < 0.25) return leaf;
    const k = r();
    if (k < 0.25) {
        const child = randomTree(r, db, depth + 1);
        const attrs = schemaOf(child, db);
        const numeric = attrs.filter(a => ['eid', 'did', 'salary', 'mgr'].includes(a));
        if (!numeric.length) return child;
        const attr = pick(r, numeric);
        const value = attr === 'salary' ? randInt(r, 45, 90) : attr === 'did' ? pick(r, [10, 20, 30]) : randInt(r, 1, 6);
        return { op: 'select', pred: { attr, cmp: pick(r, ['>', '<', '=', '>=']), value }, child };
    }
    if (k < 0.5) {
        const child = randomTree(r, db, depth + 1);
        const attrs = schemaOf(child, db).filter(() => r() < 0.5);
        return attrs.length ? { op: 'project', attrs, child } : child;
    }
    if (k < 0.65) return { op: 'join', left: randomTree(r, db, depth + 1), right: randomTree(r, db, depth + 1) };
    // union / difference over a common single attribute
    const side = (rel) => (rel === 'Employee' ? { op: 'project', attrs: ['did'], child: { op: 'rel', name: 'Employee' } } : { op: 'project', attrs: ['did'], child: { op: 'rel', name: 'Dept' } });
    const ids = { op: 'project', attrs: ['eid'], child: { op: 'select', pred: { attr: 'salary', cmp: '>', value: randInt(r, 45, 90) }, child: { op: 'rel', name: 'Employee' } } };
    const mgrs = { op: 'rename', from: 'mgr', to: 'eid', child: { op: 'project', attrs: ['mgr'], child: { op: 'rel', name: 'Dept' } } };
    const [a, b] = r() < 0.5 ? [side(pick(r, ['Employee', 'Dept'])), side(pick(r, ['Employee', 'Dept']))] : r() < 0.5 ? [ids, mgrs] : [mgrs, ids];
    return { op: k < 0.82 ? 'union' : 'diff', left: a, right: b };
}

const spread = {};
function check(tree, db, where) {
    const steps = P.generateSteps({ id: 'x', name: 'x', blurb: 'Test.', tree }, db);
    c.runs++;
    scanStrings(steps.map(s => s.explanation), (m) => c.ok(false, `${where}: ${m}`));
    const last = steps[steps.length - 1];
    c.ok(sameRel(last.out, evalTree(tree, db)), `${where}: final result ${JSON.stringify(last.out)} vs ${JSON.stringify(evalTree(tree, db))}`);
    // every node's output matches the independent evaluation of its subtree
    for (const n of last.nodes) c.ok(sameRel(last.results[n.id], evalTree(n.src, db)), `${where}: node ${n.id} (${n.op}) output`);
    // nodes are evaluated children-first
    const doneOrder = [];
    steps.forEach(s => { if ((s.phase === 'done' || s.phase === 'leaf') && !doneOrder.includes(s.nodeId)) doneOrder.push(s.nodeId); });
    for (const id of doneOrder) for (const ch of last.nodes[id].children) c.ok(doneOrder.indexOf(ch) < doneOrder.indexOf(id), `${where}: node ${id} before its child ${ch}`);

    for (let i = 0; i + 1 < steps.length; i++) {
        const s = steps[i], n = steps[i + 1];
        const p = P.predictFor(s, n);
        c.ok(Boolean(p) === (n.phase === 'tuple'), `${where} step ${i}: prompt presence`);
        if (!p) continue;
        checkPrompt(c, p, `${where} step ${i}`);
        spread[p.correct] = (spread[p.correct] ?? 0) + 1;
        const node = n.nodes[n.nodeId];
        const input = n.results[node.children[n.side]];
        const row = input.rows[n.tuple];
        const obj = Object.fromEntries(input.attrs.map((a, k) => [a, row[k]]));
        // the answer must already be decidable from step s: its inputs are complete there
        c.ok(node.children.every(ch => s.results[ch] !== undefined), `${where} step ${i}: inputs not on screen yet`);
        const out = s.out ?? { attrs: [], rows: [] };
        let truth;
        if (node.op === 'select') truth = cmp(node.src.pred, obj[node.src.pred.attr]) ? 0 : 1;
        else if (node.op === 'project') {
            const proj = node.src.attrs.map(a => obj[a]);
            truth = out.rows.some(r => JSON.stringify(r) === JSON.stringify(proj)) ? 1 : 0;
        } else if (node.op === 'join') {
            const right = s.results[node.children[1]];
            const common = input.attrs.filter(a => right.attrs.includes(a));
            truth = Math.min(3, right.rows.filter(rr => common.every(a => rr[right.attrs.indexOf(a)] === obj[a])).length);
        } else if (node.op === 'union') {
            const left = s.results[node.children[0]];
            const t = left.attrs.map(a => obj[a]);
            truth = out.rows.some(r => JSON.stringify(r) === JSON.stringify(t)) ? 1 : 0;
        } else {
            const right = s.results[node.children[1]];
            truth = right.rows.some(rr => input.attrs.every(a => rr[right.attrs.indexOf(a)] === obj[a])) ? 1 : 0;
        }
        c.eq(p.correct, truth, `${where} step ${i}: ${node.op} ground truth`);
        // and against what the next step actually did
        const did = node.op === 'join' ? Math.min(3, n.matches.length) : (['kept', 'added'].includes(n.verdict) ? 0 : 1);
        c.eq(p.correct, did, `${where} step ${i}: ${node.op} vs next`);
    }
}

for (const e of P.EXPRESSIONS) check(e.tree, P.BASE, e.id);
// The presets show what they promise on the default data.
const res = (id) => { const st = P.generateSteps(P.EXPRESSIONS.find(e => e.id === id), P.BASE); return st[st.length - 1].out.rows.map(r => r.join('|')); };
c.eq(res('dup'), ['Eng', 'Ops'], 'dup preset result');
c.eq(res('diff').sort(), ['1', '2', '6'], 'diff preset result');
c.eq(res('rename-join').sort(), ['Eng|Cara', 'Ops|Dev', 'Sales|Eli'], 'rename-join preset result');

const r = rng(1729);
for (let k = 0; k < 150; k++) for (const e of P.EXPRESSIONS) check(e.tree, P.randomDb(r), `${e.id}#${k}`);
for (let k = 0; k < 600; k++) { const db = P.randomDb(r); check(randomTree(r, db), db, `random#${k}`); }
console.log('correct-option index spread:', JSON.stringify(spread));
process.exitCode = c.report() ? 1 : 0;
