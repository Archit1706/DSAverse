import { loadPage, rng, randInt, pick, makeChecker, scanStrings, checkPrompt } from './load-page.mjs';

const P = loadPage('app/database-systems/normalization/page.js', ['generateSteps', 'predictFor', 'SCHEMAS', 'flatten']);
const c = makeChecker('normalization');

/* ── independent theory ── */
function clo(X, fds) {
    const s = new Set(X);
    for (let again = true; again;) {
        again = false;
        for (const f of fds) if (f.lhs.every(a => s.has(a)) && !f.rhs.every(a => s.has(a))) { f.rhs.forEach(a => s.add(a)); again = true; }
    }
    return s;
}
const subsets = (R) => { const out = []; for (let m = 1; m < (1 << R.length); m++) out.push(R.filter((_, i) => m & (1 << i))); return out; };
const superkey = (X, R, fds) => { const s = clo(X, fds); return R.every(a => s.has(a)); };
const keys = (R, fds) => subsets(R).filter(X => superkey(X, R, fds) && X.every(a => !superkey(X.filter(b => b !== a), R, fds) || X.length === 1 && !superkey([], R, fds)));
const primeOf = (R, fds) => new Set(keys(R, fds).flat());
const deps = (X, R, fds) => { const s = clo(X, fds); return R.filter(a => s.has(a) && !X.includes(a)); };

function in2NF(R, fds) {
    const ks = keys(R, fds), pr = primeOf(R, fds);
    return ks.every(k => subsets(k).filter(X => X.length < k.length).every(X => deps(X, R, fds).every(a => pr.has(a))));
}
function in3NF(R, fds) {
    const pr = primeOf(R, fds);
    return subsets(R).every(X => superkey(X, R, fds) || deps(X, R, fds).every(a => pr.has(a)));
}
const inBCNF = (R, fds) => subsets(R).every(X => superkey(X, R, fds) || deps(X, R, fds).length === 0);

/* Lossless join by the chase (tableau) test. */
function lossless(U, rels, fds) {
    const T = rels.map((R, i) => Object.fromEntries(U.map(a => [a, R.includes(a) ? `a_${a}` : `b${i}_${a}`])));
    for (let again = true; again;) {
        again = false;
        for (const f of fds) for (let i = 0; i < T.length; i++) for (let j = i + 1; j < T.length; j++) {
            if (!f.lhs.every(a => T[i][a] === T[j][a])) continue;
            for (const a of f.rhs) {
                if (T[i][a] === T[j][a]) continue;
                const keep = T[i][a].startsWith('a_') ? T[i][a] : T[j][a].startsWith('a_') ? T[j][a] : T[i][a];
                const drop = keep === T[i][a] ? T[j][a] : T[i][a];
                for (const row of T) for (const b of U) if (row[b] === drop) row[b] = keep;
                again = true;
            }
        }
    }
    return T.some(row => U.every(a => row[a] === `a_${a}`));
}

function naturalJoin(tables) {
    // tables: [{ attrs, rows }]
    let acc = { attrs: tables[0].attrs, rows: tables[0].rows.map(r => Object.fromEntries(tables[0].attrs.map((a, i) => [a, r[i]]))) };
    for (const t of tables.slice(1)) {
        const common = t.attrs.filter(a => acc.attrs.includes(a));
        const rows = [];
        for (const x of acc.rows) for (const r of t.rows) {
            const y = Object.fromEntries(t.attrs.map((a, i) => [a, r[i]]));
            if (common.every(a => x[a] === y[a])) rows.push({ ...x, ...y });
        }
        acc = { attrs: [...new Set([...acc.attrs, ...t.attrs])], rows };
    }
    return acc;
}
const rowSet = (rows, attrs) => new Set(rows.map(r => JSON.stringify(attrs.map(a => r[a]))));

const spread = {};
function check(schema, where, isPreset) {
    const steps = P.generateSteps(schema);
    c.runs++;
    scanStrings(steps.map(s => s.explanation), (m) => c.ok(false, `${where}: ${m}`));
    const fds = schema.fds;
    const { U, rows: baseRows } = P.flatten(schema);

    for (const [i, s] of steps.entries()) {
        for (const rel of s.relations) {
            if (rel.raw) continue;
            const ks = keys(rel.attrs, fds).map(k => k.join()).sort();
            c.eq(rel.keys.map(k => k.join()).sort(), ks, `${where} step ${i}: keys of ${rel.name}`);
        }
        if (s.kind === 'stage-ok' && s.nf) {
            const test = { '2NF': in2NF, '3NF': in3NF, BCNF: inBCNF }[s.nf];
            for (const rel of s.relations) c.ok(test(rel.attrs, fds), `${where}: ${rel.name}(${rel.attrs}) not in ${s.nf}`);
        }
        if (isPreset) c.ok(!/follows from the listed/.test(s.explanation), `${where}: preset needed a derived dependency`);
    }
    const last = steps[steps.length - 1];
    const rels = last.relations.map(r => r.attrs);
    // every attribute kept, lossless by the chase, and lossless on the actual data
    c.eq([...new Set(rels.flat())].sort(), [...U].sort(), `${where}: attributes kept`);
    // The 1NF split of a list column rests on a multivalued dependency, which an
    // FD chase cannot see; it is covered by the data check below. Chase the rest.
    const singles = (schema.multi ?? []).map(m => m.single);
    const fdRels = rels.filter(R => !R.some(a => singles.includes(a)));
    c.ok(lossless(U.filter(a => !singles.includes(a)), fdRels, fds), `${where}: decomposition not lossless (chase)`);
    const joined = naturalJoin(last.relations.map(r => ({ attrs: r.attrs, rows: r.rows })));
    const base = baseRows.map(r => Object.fromEntries(U.map((a, i) => [a, r[i]])));
    const A = rowSet(joined.rows, U), B = rowSet(base, U);
    c.ok(A.size === B.size && [...A].every(x => B.has(x)), `${where}: join of the tables (${A.size}) != original rows (${B.size})`);

    for (let i = 0; i + 1 < steps.length; i++) {
        const s = steps[i], n = steps[i + 1];
        const p = P.predictFor(s, n);
        c.ok(Boolean(p) === (s.kind === 'consider' && Boolean(s.nf)), `${where} step ${i}: prompt presence`);
        if (!p) continue;
        checkPrompt(c, p, `${where} step ${i}`);
        spread[p.correct] = (spread[p.correct] ?? 0) + 1;
        const R = s.relations.find(r => r.name === s.focus.rel).attrs;
        const X = s.focus.lhs, Adet = deps(X, R, fds), pr = primeOf(R, fds), sk = superkey(X, R, fds);
        let truth;
        if (s.nf === '2NF') truth = keys(R, fds).some(k => X.length < k.length && X.every(a => k.includes(a))) && Adet.some(a => !pr.has(a));
        else if (s.nf === '3NF') truth = !sk && Adet.some(a => !pr.has(a));
        else truth = !sk && Adet.length > 0;
        c.eq(p.correct === 0, truth, `${where} step ${i}: verdict ground truth for ${X} in ${R}`);
        c.eq(p.correct === 0, n.violates, `${where} step ${i}: verdict vs next`);
    }
    return last;
}

// presets
for (const s of P.SCHEMAS) check(s, s.id, true);
const uni = check(P.SCHEMAS[0], 'university-shape', true);
c.eq(uni.relations.map(r => `${r.name}(${r.attrs})`).sort(), [
    'Course(CourseID,Title,Dept)', 'Department(Dept,DeptHead)', 'Enrollment(StudentID,Instructor,Grade)',
    'Student(StudentID,Name)', 'StudentPhone(StudentID,Phone)', 'Teaches(Instructor,CourseID)'].sort(), 'university final schema');
c.ok(uni.lost.length === 1, 'university loses exactly one dependency in BCNF');

// random schemas with random data that satisfies the dependencies
const r = rng(4242);
for (let k = 0; k < 400; k++) {
    const attrs = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].slice(0, randInt(r, 3, 7));
    const fds = [];
    for (let j = randInt(r, 1, 5); j > 0; j--) {
        const lhs = [...new Set([pick(r, attrs), ...(r() < 0.4 ? [pick(r, attrs)] : [])])].sort();
        const rhs = [...new Set([pick(r, attrs), ...(r() < 0.3 ? [pick(r, attrs)] : [])])].filter(a => !lhs.includes(a));
        if (rhs.length) fds.push({ lhs, rhs });
    }
    const rows = Array.from({ length: randInt(r, 2, 7) }, () => attrs.map(() => randInt(r, 1, 3)));
    // repair the data until every FD holds
    for (let again = true; again;) {
        again = false;
        for (const f of fds) for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
            if (!f.lhs.every(a => rows[i][attrs.indexOf(a)] === rows[j][attrs.indexOf(a)])) continue;
            // merge toward the smaller value, so values only decrease and this terminates
            for (const a of f.rhs) { const x = attrs.indexOf(a); if (rows[j][x] !== rows[i][x]) { const v = Math.min(rows[i][x], rows[j][x]); rows[i][x] = v; rows[j][x] = v; again = true; } }
        }
    }
    check({ id: `random${k}`, name: 'R', table: 'R', attrs, multi: [], fds, names: {}, rows, anomalies: [] }, `random#${k} ${attrs.join('')} ${fds.map(f => `${f.lhs.join('')}->${f.rhs.join('')}`).join(' ')}`, false);
}
console.log('correct-option index spread:', JSON.stringify(spread));
process.exitCode = c.report() ? 1 : 0;
