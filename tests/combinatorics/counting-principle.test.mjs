import { loadPure, checkPageShape, makeChecker, rng, enumProduct, walkSteps, auditPrompts } from './harness.mjs';

const FILE = 'app/combinatorics/counting-principle/page.js';
const { ok, report } = makeChecker('counting-principle');
const P = loadPure(FILE, ['stage', 'countOf', 'leavesOf', 'pathOf', 'leafOf', 'outcomeText', 'buildStages', 'STEPS', 'predictFor', 'SHIRT', 'PANTS', 'SHOES']);
checkPageShape('counting-principle', FILE, ok);

// leaves = product, against enumeration; pathOf/leafOf are inverse and follow enumeration order
const r = rng(7);
for (let t = 0; t < 400; t++) {
    const d = r.int(1, 4);
    const counts = Array.from({ length: d }, () => r.int(1, 4));
    const split = r.next() < 0.3 ? [r.int(1, 3), r.int(1, 3)] : null;
    const shownCounts = split ? [split[0] + split[1], ...counts.slice(1)] : counts;
    const stages = P.buildStages(shownCounts, split);
    const all = enumProduct(shownCounts);
    ok(P.leavesOf(stages) === all.length, `leaves ${P.leavesOf(stages)} vs enumeration ${all.length} for ${shownCounts}`);
    ok(stages.every((s, i) => P.countOf(s) === shownCounts[i]), 'buildStages sizes');
    if (split) ok(stages[0].groups[0].size + stages[0].groups[1].size === P.countOf(stages[0]), 'groups add to the stage size');
    all.forEach((tuple, j) => {
        ok(JSON.stringify(P.pathOf(stages, j)) === JSON.stringify(tuple), `pathOf(${j}) = ${P.pathOf(stages, j)} vs ${tuple}`);
        ok(P.leafOf(stages, tuple) === j, `leafOf(${tuple}) = ${P.leafOf(stages, tuple)} vs ${j}`);
    });
    // every outcome text is distinct: one leaf per outcome
    const texts = new Set(all.map((_, j) => P.outcomeText(stages, j)));
    ok(texts.size === all.length, 'outcome texts are not distinct');
}

// the tour
const steps = P.STEPS;
const records = walkSteps('counting-principle', steps, P.predictFor, ok, (s, next, p, where) => {
    const truth = String(P.leavesOf(next.stages));
    ok(p.options[p.correct] === truth, `${where}: marks ${p.options[p.correct]} but the next step has ${truth} leaves`);
    // independent truth: either-or adds, a new stage multiplies, a reorder keeps the product
    let indep;
    if (s.pending === 'reorder') indep = s.stages.map(P.countOf).reduce((a, b) => a * b, 1);
    else if (s.pending.groups) indep = s.pending.groups.reduce((a, g) => a + g.size, 0);
    else indep = enumProduct([...s.stages.map(P.countOf), P.countOf(s.pending)]).length;
    ok(p.options[p.correct] === String(indep), `${where}: independent count ${indep}`);
});
ok(records.length === 6, `expected 6 prompts, got ${records.length}`);
for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (['grow', 'reordered'].includes(s.kind)) {
        ok(s.explanation.includes(String(P.leavesOf(s.stages))), `step ${i} explanation does not quote ${P.leavesOf(s.stages)}`);
    }
    if (s.kind === 'intro' && s.pending && s.pending !== 'reorder') {
        const next = steps[i + 1];
        ok(next.stages.length === s.stages.length + 1 && next.stages[next.stages.length - 1].name === s.pending.name && P.countOf(next.stages[next.stages.length - 1]) === P.countOf(s.pending), `step ${i}: next step does not grow the pending stage`);
    }
}
const path = steps.find(s => s.kind === 'path');
ok(P.outcomeText(path.stages, path.highlight) === 'blue, khakis, boots', `path outcome ${P.outcomeText(path.stages, path.highlight)}`);
ok(path.explanation.includes(`leaf ${path.highlight + 1} of 12`), 'path explanation leaf number');
const audit = auditPrompts('counting-principle', records, ok);

const res = report();
console.log(`counting-principle: ${res.checks} checks, ${res.failures} failures, ${steps.length} steps`);
const result = { ...res, audit };
export default result;
