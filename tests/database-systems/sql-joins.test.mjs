// Every join against its definition, on random tables with NULLs and duplicates.
import { checker } from '../lib/harness.mjs';
import { createRng } from '../../lib/random.js';
import { DEPARTMENTS, DEPARTMENTS_DUP, EMPLOYEES, JOINS, generateSteps, sqlFor } from '../../lib/visualizers/sqlJoins.js';

const { ok, clean, done } = checker('sql-joins');
const key = (r) => `${r.l}:${r.r}`;

function expected(join, L, R) {
    const pairs = [];
    L.forEach((a, l) => R.forEach((b, r) => { if (join === 'cross' || (a.dept !== null && a.dept === b.id)) pairs.push({ l, r }); }));
    if (join === 'left' || join === 'full') L.forEach((_, l) => { if (!pairs.some((p) => p.l === l)) pairs.push({ l, r: null }); });
    if (join === 'right' || join === 'full') R.forEach((_, r) => { if (!pairs.some((p) => p.r === r)) pairs.push({ l: null, r }); });
    return pairs.map(key).sort().join();
}
function check(L, R) {
    for (const { id } of JOINS) {
        const steps = generateSteps(id, L, R);
        ok(steps.at(-1).out.map(key).sort().join() === expected(id, L, R), () => `${id} on ${JSON.stringify([L, R])}`);
        steps.forEach((s, i) => {
            ok(clean(s.explanation.replace(/NULL/g, '')), s.explanation);
            ok(s.out.length === (steps[i - 1]?.out.length ?? 0) + s.fresh, 'the highlighted rows are the new ones');
        });
    }
}
check(EMPLOYEES, DEPARTMENTS);
check(EMPLOYEES, DEPARTMENTS_DUP);
const size = (j, R) => generateSteps(j, EMPLOYEES, R).at(-1).out.length;
ok(size('inner', DEPARTMENTS) === 3 && size('inner', DEPARTMENTS_DUP) === 5, 'the 3 to 5 rows quoted on the page');
const rng = createRng(4);
for (let t = 0; t < 1500; t++) {
    const val = () => (rng.chance(0.2) ? null : rng.int(1, 4));
    check(Array.from({ length: rng.int(0, 6) }, (_, i) => ({ name: `E${i}`, dept: val() })), Array.from({ length: rng.int(0, 5) }, (_, i) => ({ id: val(), title: `D${i}` })));
}
ok(!sqlFor('cross').includes('ON') && sqlFor('left').includes('LEFT JOIN departments d\n  ON'), 'SQL text');
done();
