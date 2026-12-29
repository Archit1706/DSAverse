"use client";

import React, { useMemo, useState } from 'react';
import StepPage, { Choices, Panel } from '@/components/StepPage';
import CodeBlock from '@/components/CodeBlock';
import { DEPARTMENTS, DEPARTMENTS_DUP, EMPLOYEES, JOINS, generateSteps, sqlFor } from '@/lib/visualizers/sqlJoins';

const quizQuestions = [
    {
        question: 'Five employees LEFT JOIN departments. One has no matching department. What happens to that employee?',
        options: ['The row is dropped from the result', 'The query fails with a NULL error', 'The row is kept, with NULL department columns', 'The row is paired with every one of the departments'],
        correct: 2,
        explanation: 'A left join keeps every row of the left table. Where nothing matches, the columns from the right table are filled with NULL.',
    },
    {
        question: 'Two rows have NULL in the join column, one in each table. Does an INNER JOIN match them?',
        options: ['No, NULL = NULL is not true', 'Yes, equal values always match', 'Yes, but only in a FULL OUTER JOIN', 'No, unless the column is indexed'],
        correct: 0,
        explanation: 'Comparing anything with NULL gives unknown, and a join keeps only pairs whose condition is true. Use IS NOT DISTINCT FROM where NULLs should match.',
    },
    {
        question: 'You add WHERE d.title = \'Sales\' to a LEFT JOIN on departments d. What does the query now behave like?',
        options: ['A CROSS JOIN with a filter', 'A FULL OUTER JOIN on title', 'The same LEFT JOIN as before', 'An INNER JOIN of the tables'],
        correct: 3,
        explanation: 'Unmatched rows have NULL in d.title, so the WHERE clause removes them. To keep them, put the condition in the ON clause.',
    },
];

const codeExample = `-- Employees with no department: a left join that keeps only the misses
SELECT e.name
FROM employees e
LEFT JOIN departments d ON e.dept = d.id
WHERE d.id IS NULL;

-- Head count per department, including empty ones
SELECT d.title, COUNT(e.name) AS people   -- COUNT(*) would report 1, not 0
FROM departments d
LEFT JOIN employees e ON e.dept = d.id
GROUP BY d.id, d.title;

-- Filter the right table without losing left rows: use ON, not WHERE
SELECT e.name, d.title
FROM employees e
LEFT JOIN departments d ON e.dept = d.id AND d.title = 'Sales';`;

const Null = () => <span className="text-slate-500 italic">NULL</span>;
const cell = (v) => (v === null || v === undefined ? <Null /> : v);

function Table({ caption, head, rows, tone }) {
    return (
        <div className="min-w-0 overflow-x-auto">
            <table className="w-full text-sm">
                <caption className="text-left text-xs text-slate-400 pb-1.5">{caption}</caption>
                <thead><tr>{head.map((h, i) => <th key={i} className="text-left font-mono font-normal text-slate-400 px-2 py-1 border-b border-slate-700">{h}</th>)}</tr></thead>
                <tbody>{rows.map((r, i) => <tr key={i} className={`transition-colors duration-300 ${tone(i)}`}>{r.map((v, j) => <td key={j} className="font-mono px-2 py-1.5 border-b border-slate-800 whitespace-nowrap">{cell(v)}</td>)}</tr>)}</tbody>
            </table>
        </div>
    );
}

export default function SqlJoinsPage() {
    const [join, setJoin] = useState('inner');
    const [dup, setDup] = useState(false);
    const depts = dup ? DEPARTMENTS_DUP : DEPARTMENTS;
    const steps = useMemo(() => generateSteps(join, EMPLOYEES, depts), [join, depts]);
    const counts = useMemo(() => JOINS.map((j) => ({ ...j, rows: generateSteps(j.id, EMPLOYEES, depts).at(-1).out.length })), [depts]);

    const stage = (step) => (
        <div className="space-y-6">
            <div className="grid sm:grid-cols-2 gap-6">
                <Table caption="employees e" head={['name', 'dept']} rows={EMPLOYEES.map((e) => [e.name, e.dept])}
                    tone={(i) => (i === step.l ? (step.phase === 'miss' ? 'bg-red-500/30 text-red-200' : 'bg-yellow-400 text-slate-900') : 'text-slate-200')} />
                <Table caption="departments d" head={['id', 'title']} rows={depts.map((d) => [d.id, d.title])}
                    tone={(i) => (step.rs.includes(i) ? (step.phase === 'unmatched-right' ? 'bg-red-500/30 text-red-200' : 'bg-yellow-400 text-slate-900') : 'text-slate-200')} />
            </div>
            <Table caption={`Result: ${step.out.length} ${step.out.length === 1 ? 'row' : 'rows'}`} head={['e.name', 'e.dept', 'd.id', 'd.title']}
                rows={step.out.map(({ l, r }) => [l === null ? null : EMPLOYEES[l].name, l === null ? null : EMPLOYEES[l].dept, r === null ? null : depts[r].id, r === null ? null : depts[r].title])}
                tone={(i) => (i >= step.out.length - step.fresh ? 'bg-green-500/25 text-green-200' : 'text-slate-200')} />
        </div>
    );

    return (
        <StepPage
            accent="teal"
            back={{ href: '/database-systems', label: 'Database Systems' }}
            title="SQL Joins Visualizer"
            intro="A join pairs rows from two tables. The join types differ only in what they do with rows that find no partner. Step through INNER, LEFT, RIGHT, FULL and CROSS on the same data."
            facts={['5 join types', 'NULLs included', 'Duplicate matches']}
            steps={steps}
            stage={stage}
            options={(
                <div className="space-y-3">
                    <Choices label="Join type" value={join} onChange={setJoin} items={JOINS} />
                    <label className="flex items-center gap-2 text-sm text-slate-300">
                        <input type="checkbox" checked={dup} onChange={(e) => setDup(e.target.checked)} className="accent-blue-500" />
                        Give department 20 a second row
                    </label>
                </div>
            )}
            code={codeExample}
            language="sql"
            quiz={quizQuestions}
            aside={() => (
                <>
                    <Panel title="This query"><CodeBlock code={sqlFor(join)} language="sql" /></Panel>
                    <Panel title="Rows returned">
                        <table className="w-full text-sm"><tbody>
                            {counts.map((j) => (
                                <tr key={j.id} className={`border-t border-slate-800 first:border-0 ${j.id === join ? 'text-blue-300' : 'text-slate-200'}`}>
                                    <td className="py-1.5"><div>{j.name}</div><div className="text-xs text-slate-400">{j.keeps}</div></td>
                                    <td className="py-1.5 text-right font-mono text-lg">{j.rows}</td>
                                </tr>
                            ))}
                        </tbody></table>
                    </Panel>
                </>
            )}
            notes={(
                <Panel title="Why a Venn diagram misleads">
                    <p className="text-sm text-slate-300 leading-relaxed">Joins are often drawn as two overlapping circles, but circles describe sets of the same kind of thing. A join pairs different things, and one row can pair with several others. Give department 20 a second row above: the inner join grows from 3 rows to 5, though neither circle gained any overlap to show it. This is the usual cause of totals that come out too high after adding a join.</p>
                </Panel>
            )}
        />
    );
}
