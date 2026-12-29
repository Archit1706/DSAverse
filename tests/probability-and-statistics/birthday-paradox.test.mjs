import { loadPure, checkPageShape, makeChecker, close, walkSteps, auditPrompts } from './harness.mjs';

const FILE = 'app/probability-and-statistics/birthday-paradox/page.js';
const { ok, report } = makeChecker('birthday-paradox');
const P = loadPure(FILE, ['DAYS', 'noMatch', 'exactShared', 'pairs', 'approxShared', 'peopleFor', 'roomOf', 'hasMatch', 'simulateShare', 'SIM_NS', 'STEPS', 'predictFor', 'SEED', 'TRIALS']);
checkPageShape('birthday-paradox', FILE, ok);

// the curve against 1 − ∏(365 − i)/365 computed independently, with exact rationals for small n
for (let n = 1; n <= 120; n++) {
    let prod = 1;
    for (let i = 0; i < n; i++) prod *= (365 - i) / 365;
    ok(close(P.exactShared(n), 1 - prod, 1e-12), `curve n=${n}`);
    ok(P.exactShared(n) >= P.exactShared(Math.max(n - 1, 1)) - 1e-15, 'curve increases');
    ok(P.pairs(n) === (n * (n - 1)) / 2, 'pairs');
}
// exact rational check for n ≤ 12 with BigInt: 365^n − 365·364·…·(365 − n + 1) over 365^n
for (let n = 1; n <= 12; n++) {
    let num = 1n, den = 1n;
    for (let i = 0; i < n; i++) { num *= BigInt(365 - i); den *= 365n; }
    ok(Math.abs(P.exactShared(n) - Number(den - num) / Number(den)) < 1e-14, `rational n=${n}`);
}
ok(Math.abs(P.exactShared(23) - 0.507297) < 1e-6 && P.peopleFor(0.5) === 23 && P.peopleFor(0.99) === 57, 'the famous numbers');
ok(P.exactShared(366) === 1, 'pigeonhole: 366 people');
// the approximation is close for moderate n
for (const n of [10, 23, 40, 60]) ok(Math.abs(P.approxShared(n) - P.exactShared(n)) < 0.012, `approximation n=${n}`);
// the seeded simulation: reproducible, and within statistical tolerance of the curve
for (const n of P.SIM_NS) {
    const a = P.simulateShare(n, 4000, 7), b = P.simulateShare(n, 4000, 7);
    ok(a === b, 'simulation is reproducible');
    const p = P.exactShared(n), se = Math.sqrt((p * (1 - p)) / 4000);
    ok(Math.abs(a - p) <= 4.5 * se + 1e-9, `simulation n=${n}: ${a} vs ${p}`);
}
// rooms: n birthdays in range; hasMatch agrees with a set-size check
for (let seed = 1; seed < 300; seed++) {
    const n = 2 + (seed % 60);
    const room = P.roomOf(n, seed);
    ok(room.length === n && room.every(d => Number.isInteger(d) && d >= 0 && d < 365), 'room days');
    ok(P.hasMatch(room) === (new Set(room).size < n), 'hasMatch');
}

const steps = P.STEPS;
const records = walkSteps('birthday-paradox', steps, P.predictFor, ok, (s, next, p, where) => {
    const answer = p.options[p.correct];
    if (s.question === 'p23') ok(answer === 'about 51%' && Math.round(P.exactShared(23) * 100) === 51, `${where}: p23`);
    else if (s.question === 'pairs') ok(answer === String((23 * 22) / 2), `${where}: pairs`);
    else if (s.question === 'p99') { ok(answer === '57' && P.exactShared(57) >= 0.99 && P.exactShared(56) < 0.99, `${where}: p99`); ok(next.n === 57, `${where}: next n`); }
    else ok(answer === '100%', `${where}: 366`);
    ok(next.explanation.includes(answer.replace('about ', '')), `${where}: next explanation quotes ${answer}`);
});
ok(records.length === 4, `expected 4 prompts, got ${records.length}`);
auditPrompts('birthday-paradox', records, ok);

const res = report();
console.log(`birthday-paradox: ${res.checks} checks, ${res.failures} failures, ${steps.length} steps`);
export default res;
