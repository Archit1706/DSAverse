import { loadPure, checkPageShape, makeChecker, rng, close, walkSteps, auditPrompts } from './harness.mjs';

const FILE = 'app/probability-and-statistics/bayes-theorem/page.js';
const { ok, report } = makeChecker('bayes-theorem');
const P = loadPure(FILE, ['tally', 'posterior', 'pct', 'BASE', 'STEPS', 'predictFor']);
checkPageShape('bayes-theorem', FILE, ok);

// Bayes against counting an explicit population, person by person
const r = rng(17);
for (let t = 0; t < 2000; t++) {
    const total = r.int(10, 1000), sick = r.int(0, total), healthy = total - sick;
    const sens = Math.round(r.range(0.5, 1) * 100) / 100, fpr = Math.round(r.range(0, 0.3) * 100) / 100;
    const T = P.tally({ sick, healthy, sens, fpr });
    // build the population exactly as the picture does and count
    const people = [];
    for (let i = 0; i < sick; i++) people.push({ sick: true, pos: i < Math.round(sick * sens) });
    for (let i = 0; i < healthy; i++) people.push({ sick: false, pos: i < Math.round(healthy * fpr) });
    const pos = people.filter(p => p.pos), tp = pos.filter(p => p.sick).length;
    ok(T.tp === tp && T.pos === pos.length && T.fp === pos.length - tp, 'tally vs population');
    ok(T.tp + T.fn === sick && T.fp + T.tn === healthy, 'tally partitions');
    // exact posterior from the definition P(S ∩ +) / P(+), with fractional people (no rounding)
    const prior = sick / total;
    const exact = (sens * sick) / (sens * sick + fpr * healthy || 1);
    ok(close(P.posterior(prior, sens, fpr), sens * sick + fpr * healthy > 0 ? exact : 0, 1e-12), 'posterior vs definition');
    // rounding people moves the count-based answer only a little
    if (T.pos > 20) ok(Math.abs(T.tp / T.pos - P.posterior(prior, sens, fpr)) < 0.06, `count vs exact ${T.tp}/${T.pos} vs ${P.posterior(prior, sens, fpr)}`);
}
// a second test multiplies the odds by the likelihood ratio again
for (let t = 0; t < 500; t++) {
    const prior = r.range(0.001, 0.5), sens = r.range(0.5, 1), fpr = r.range(0.01, 0.3);
    const p1 = P.posterior(prior, sens, fpr), p2 = P.posterior(p1, sens, fpr);
    const odds = (p) => p / (1 - p);
    ok(close(odds(p2), odds(prior) * (sens / fpr) ** 2, 1e-9), 'odds form after two tests');
}

const steps = P.STEPS;
const records = walkSteps('bayes-theorem', steps, P.predictFor, ok, (s, next, p, where) => {
    const answer = p.options[p.correct];
    const T = P.tally(s);
    if (s.question === 'fp') {
        ok(Number(answer) === Math.round(s.healthy * s.fpr), `${where}: fp ${answer}`);
        ok(['all', 'positives'].includes(next.show), `${where}: next step shows the false positives`);
    } else {
        ok(answer === `${Math.round((T.tp / T.pos) * 100)}%`, `${where}: posterior ${answer}`);
        // the rounded count answer is within 2 points of the exact posterior
        ok(Math.abs(Number(answer.replace('%', '')) / 100 - P.posterior(s.sick / (s.sick + s.healthy), s.sens, s.fpr)) < 0.02, `${where}: count answer far from exact`);
        ok(next.show === 'positives', `${where}: next step shows the positives`);
    }
    ok(next.explanation.includes(answer.replace('%', '')), `${where}: next explanation quotes ${answer}`);
});
ok(records.length === 4, `expected 4 prompts, got ${records.length}`);
// the numbers the tour quotes
ok(P.tally(steps[4]).fp === 89 && P.tally(steps[4]).tp === 9, 'tour: 9 and 89');
ok(P.tally(steps[9]).tp === 90 && P.tally(steps[9]).fp === 81, 'tour: 90 and 81');
ok(P.tally(steps[11]).tp === 8 && P.tally(steps[11]).fp === 8, 'tour: 8 and 8');
auditPrompts('bayes-theorem', records, ok);

const res = report();
console.log(`bayes-theorem: ${res.checks} checks, ${res.failures} failures, ${steps.length} steps`);
export default res;
