/* SQL joins, row by row. NULL is null, and null matches nothing, itself included. */

export const EMPLOYEES = [
    { name: 'Ana', dept: 10 },
    { name: 'Ben', dept: 20 },
    { name: 'Cara', dept: 20 },
    { name: 'Dev', dept: null },
    { name: 'Eli', dept: 40 },
];
export const DEPARTMENTS = [
    { id: 10, title: 'Sales' },
    { id: 20, title: 'Engineering' },
    { id: 30, title: 'Legal' },
];
/** The same departments with a second row for 20, to show rows multiplying. */
export const DEPARTMENTS_DUP = [...DEPARTMENTS.slice(0, 2), { id: 20, title: 'Research' }, DEPARTMENTS[2]];

export const JOINS = [
    { id: 'inner', name: 'INNER JOIN', keeps: 'Only pairs that match' },
    { id: 'left', name: 'LEFT JOIN', keeps: 'Every employee, matched or not' },
    { id: 'right', name: 'RIGHT JOIN', keeps: 'Every department, matched or not' },
    { id: 'full', name: 'FULL OUTER JOIN', keeps: 'Every row from both tables' },
    { id: 'cross', name: 'CROSS JOIN', keeps: 'Every possible pair, no condition' },
];

export const sqlFor = (join) => {
    const { name } = JOINS.find((j) => j.id === join);
    return `SELECT e.name, e.dept,\n       d.id, d.title\nFROM employees e\n${name} departments d${join === 'cross' ? '' : '\n  ON e.dept = d.id'};`;
};

export function generateSteps(join, left = EMPLOYEES, right = DEPARTMENTS) {
    const { name, keeps } = JOINS.find((j) => j.id === join);
    const out = [];
    const usedRight = new Set();
    const steps = [];
    const push = (s) => steps.push({ l: null, rs: [], fresh: 0, ...s, out: out.map((r) => ({ ...r })) });
    push({ phase: 'start', explanation: `${name}: ${keeps.toLowerCase()}. Take the employees one at a time and look for departments ${join === 'cross' ? 'to pair them with' : 'where e.dept = d.id'}.` });

    left.forEach((e, l) => {
        const rs = right.map((_, i) => i).filter((i) => join === 'cross' || (e.dept !== null && right[i].id !== null && right[i].id === e.dept));
        rs.forEach((i) => { usedRight.add(i); out.push({ l, r: i }); });
        let fresh = rs.length, explanation;
        if (join === 'cross') explanation = `${e.name} is paired with all ${rs.length} departments. There is no condition to fail.`;
        else if (rs.length === 1) explanation = `${e.name} has dept ${e.dept}, which matches ${right[rs[0]].title}. One row goes into the result.`;
        else if (rs.length > 1) explanation = `${e.name} has dept ${e.dept}, which matches ${rs.length} departments, so ${e.name} appears ${rs.length} times. A join multiplies rows; it does not pick one.`;
        else {
            const why = e.dept === null ? `${e.name}'s dept is NULL. NULL = anything is unknown, never true, so it matches nothing.` : `${e.name} has dept ${e.dept}, and no department has that id.`;
            if (join === 'left' || join === 'full') { out.push({ l, r: null }); fresh = 1; explanation = `${why} ${name} keeps the employee anyway and fills the department columns with NULL.`; }
            else explanation = `${why} ${name} drops the row.`;
        }
        push({ phase: rs.length ? 'match' : 'miss', l, rs, fresh, explanation });
    });

    if (join === 'right' || join === 'full') {
        right.forEach((d, i) => {
            if (usedRight.has(i)) return;
            out.push({ l: null, r: i });
            push({ phase: 'unmatched-right', rs: [i], fresh: 1, explanation: `No employee matched ${d.title}. ${name} keeps the department and fills the employee columns with NULL.` });
        });
    }
    push({ phase: 'done', explanation: `The result has ${out.length} rows from ${left.length} employees and ${right.length} departments. ${join === 'cross' ? `That is ${left.length} × ${right.length}: the product of the two tables.` : 'Compare the row count with another join type to see exactly which rows it adds or drops.'}` });
    return steps;
}
