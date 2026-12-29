import { loadPage, rng, makeChecker, scanStrings, checkPrompt } from './load-page.mjs';

const P = loadPage('app/database-systems/sql-query-order/page.js', ['generateSteps', 'predictFor', 'QUERIES', 'DATA', 'randomData', 'LOGICAL']);
const c = makeChecker('sql-query-order');

/* Independent, direct evaluation of each preset query. */
function direct(id, data) {
    const joined = data.employees.flatMap(e => {
        const d = data.departments.find(x => x.id === e.dept);
        return d ? [{ ...e, dname: d.name }] : [];
    });
    const stableSort = (arr, f) => arr.map((x, i) => [x, i]).sort((a, b) => f(a[0], b[0]) || a[1] - b[1]).map(p => p[0]);
    if (id === 'report') {
        const w = joined.filter(e => e.salary > 50000);
        const keys = [...new Set(w.map(e => e.dname))];
        const groups = keys.map(k => w.filter(e => e.dname === k)).filter(g => g.length >= 2);
        const out = groups.map(g => ({ dept: g[0].dname, headcount: g.length, avg_salary: Math.round(g.reduce((n, e) => n + e.salary, 0) / g.length) }));
        return { rows: stableSort(out, (a, b) => b.avg_salary - a.avg_salary).slice(0, 1), counts: { FROM: data.employees.length, JOIN: joined.length, WHERE: w.length, 'GROUP BY': keys.length, HAVING: groups.length } };
    }
    if (id === 'distinct') {
        const w = joined.filter(e => e.salary >= 60000);
        const names = [...new Set(w.map(e => e.dname))];
        return { rows: [...names].sort((a, b) => a.localeCompare(b)).slice(0, 2).map(dept => ({ dept })), counts: { FROM: data.employees.length, JOIN: joined.length, WHERE: w.length, SELECT: w.length, DISTINCT: names.length } };
    }
    if (id === 'alias') return { error: true };
    const w = data.employees.filter(e => e.salary / 12 > 6000);
    return { rows: stableSort(w.map(e => ({ name: e.name, monthly: Math.round(e.salary / 12) })), (a, b) => b.monthly - a.monthly), counts: { FROM: data.employees.length, WHERE: w.length } };
}

const spread = {};
function check(q, data, where) {
    const steps = P.generateSteps(q, data);
    c.runs++;
    scanStrings(steps.map(s => s.explanation), (m) => c.ok(false, `${where}: ${m}`));
    const want = direct(q.id, data);
    const last = steps[steps.length - 1];
    if (want.error) {
        c.eq(last.kind, 'error', `${where}: alias query errors`);
        c.eq(last.stage, 'WHERE', `${where}: error at WHERE`);
        c.ok(!last.ran.includes('SELECT'), `${where}: SELECT never ran`);
    } else {
        c.eq(last.rows.map(r => r.vals), want.rows, `${where}: result`);
        for (const [k, v] of Object.entries(want.counts)) c.eq(last.counts[k], v, `${where}: count after ${k}`);
        // every clause ran exactly once, in logical order
        const clauses = P.LOGICAL.filter(cl => q.lines.some(l => l.clause === cl || l.also === cl));
        c.eq(last.ran, clauses, `${where}: clauses ran in logical order`);
    }
    // marked rows are exactly the ones that disappear in the next step
    for (let i = 0; i + 1 < steps.length; i++) {
        const s = steps[i], n = steps[i + 1];
        if (s.kind === 'mark') {
            const gone = s.rows.filter(r => r.marked).map(r => r.id);
            c.ok(gone.every(id => !n.rows.some(r => r.id === id)), `${where} step ${i}: marked row survived`);
            c.eq(n.rows.length, s.rows.length - gone.length, `${where} step ${i}: unmarked rows kept`);
        }
        const p = P.predictFor(s, n);
        const owed = n.stage !== s.stage && P.LOGICAL.includes(n.stage);
        if (!p) {
            if (owed) {
                const remaining = P.LOGICAL.filter(cl => q.lines.some(l => l.clause === cl || l.also === cl)).filter(cl => !s.ran.includes(cl));
                c.ok(remaining.length < 2, `${where} step ${i}: missing clause prompt`);
            }
            continue;
        }
        c.ok(owed, `${where} step ${i}: prompt mid-clause`);
        checkPrompt(c, p, `${where} step ${i}`);
        spread[p.correct] = (spread[p.correct] ?? 0) + 1;
        if (p.options.includes('The alias works')) {
            c.eq(p.correct, n.stage === 'WHERE' ? 1 : 0, `${where} step ${i}: alias truth`);
            c.eq(p.correct, n.kind === 'error' ? 1 : 0, `${where} step ${i}: alias vs next`);
        } else {
            const clauses = P.LOGICAL.filter(cl => q.lines.some(l => l.clause === cl || l.also === cl));
            const truth = clauses.find(cl => !s.ran.includes(cl));
            c.eq(p.options[p.correct], truth, `${where} step ${i}: next clause truth`);
            c.eq(p.options[p.correct], n.stage, `${where} step ${i}: next clause vs next`);
            c.eq([...p.options], [...p.options].sort(), `${where} step ${i}: options alphabetical`);
        }
    }
}

for (const q of P.QUERIES) check(q, P.DATA, q.id);
const r = rng(2718);
for (let k = 0; k < 600; k++) for (const q of P.QUERIES) check(q, P.randomData(r), `${q.id}#${k}`);
console.log('correct-option index spread:', JSON.stringify(spread));
process.exitCode = c.report() ? 1 : 0;
