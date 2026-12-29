import { loadPure, checkPageShape, makeChecker, enumProduct, walkSteps, auditPrompts, gcd } from './harness.mjs';

const FILE = 'app/probability-and-statistics/sample-spaces-and-events/page.js';
const { ok, report } = makeChecker('sample-spaces-and-events');
const P = loadPure(FILE, ['frac', 'diceSpace', 'coinSpace', 'heads', 'DICE_EVENTS', 'COIN_EVENTS', 'spaceOf', 'eventsOf', 'keysOf', 'viewKeys', 'STEPS', 'predictFor']);
checkPageShape('sample-spaces-and-events', FILE, ok);

// independent sample spaces
const dice = enumProduct([6, 6]).map(([a, b]) => [a + 1, b + 1]);
ok(P.diceSpace().length === 36 && P.diceSpace().every((o, i) => o.dice[0] === dice[i][0] && o.dice[1] === dice[i][1]), 'dice space');
for (let n = 1; n <= 5; n++) {
    const cs = P.coinSpace(n);
    ok(cs.length === 2 ** n && new Set(cs.map(o => o.key)).size === 2 ** n && cs.every(o => /^[HT]+$/.test(o.key) && o.key.length === n), `coin space ${n}`);
}
// events against direct predicates
const direct = {
    sum7: ([a, b]) => a + b === 7, firstEven: ([a]) => a % 2 === 0, doubles: ([a, b]) => a === b,
    sum8: ([a, b]) => a + b === 8, high: ([a, b]) => a + b >= 10, six: ([a, b]) => a === 6 || b === 6,
};
for (const [name, f] of Object.entries(direct)) {
    ok(P.keysOf(P.diceSpace(), P.DICE_EVENTS[name].test).size === dice.filter(f).length, `dice event ${name}`);
}
for (let n = 1; n <= 4; n++) {
    const cs = P.coinSpace(n);
    const h = (s) => s.split('').filter(c => c === 'H').length;
    ok(P.keysOf(cs, P.COIN_EVENTS.atLeast2H.test).size === cs.filter(o => h(o.key) >= 2).length, 'atLeast2H');
    ok(P.keysOf(cs, P.COIN_EVENTS.atLeast1H.test).size === 2 ** n - 1, 'atLeast1H');
}
// set algebra: |A ∪ B| = |A| + |B| − |A ∩ B|, De Morgan, complement — for every pair of dice events
const names = Object.keys(P.DICE_EVENTS);
for (const a of names) for (const b of names) {
    const sp = P.diceSpace();
    const A = P.keysOf(sp, P.DICE_EVENTS[a].test), B = P.keysOf(sp, P.DICE_EVENTS[b].test);
    const U = P.viewKeys(sp, A, B, 'union'), I = P.viewKeys(sp, A, B, 'inter'), Ac = P.viewKeys(sp, A, B, 'compA');
    ok(U.size === A.size + B.size - I.size, `inclusion-exclusion ${a},${b}`);
    ok(Ac.size === 36 - A.size && [...Ac].every(k => !A.has(k)), `complement ${a}`);
    const notU = sp.filter(o => !U.has(o.key)).length;
    const Bc = sp.filter(o => !B.has(o.key)).map(o => o.key);
    ok(notU === [...Ac].filter(k => Bc.includes(k)).length, `De Morgan ${a},${b}`);
}
// frac reduces correctly
for (let d = 1; d <= 40; d++) for (let n = 0; n <= d; n++) {
    const f = P.frac(n, d);
    if (n === 0) ok(f === '0', 'frac 0'); else if (n === d) ok(f === '1', 'frac 1');
    else { const [x, y] = f.split('/').map(Number); ok(x * d === y * n && gcd(x, y) === 1, `frac ${n}/${d} = ${f}`); }
}

const steps = P.STEPS;
const records = walkSteps('sample-spaces-and-events', steps, P.predictFor, ok, (s, next, p, where) => {
    const answer = p.options[p.correct];
    const sp = s.exp === 'dice' ? dice.map(([a, b]) => ({ dice: [a, b], key: `${a},${b}` })) : P.coinSpace(s.nCoins);
    const ev = s.exp === 'dice' ? P.DICE_EVENTS : P.COIN_EVENTS;
    if (s.question === 'count') {
        const n = sp.filter(ev[s.target].test).length;
        ok(answer === String(n), `${where}: count ${answer} vs ${n}`);
        ok(next.A === s.target && next.view === 'A', `${where}: next step does not show the event`);
    } else if (s.question === 'inter' || s.question === 'union') {
        const A = sp.filter(ev[s.A].test).map(o => o.key), B = new Set(sp.filter(ev[s.B].test).map(o => o.key));
        const inter = A.filter(k => B.has(k)).length;
        const truth = s.question === 'inter' ? inter : A.length + B.size - inter;
        ok(answer === String(truth), `${where}: ${s.question} ${answer} vs ${truth}`);
        ok(next.view === s.question, `${where}: next view`);
    } else {
        const n = sp.filter(ev[s.target].test).length;
        const [x, y] = answer.split('/').map(Number);
        ok(x / y === n / sp.length, `${where}: complement prob ${answer}`);
        ok(next.view === 'compA' && next.A === s.target, `${where}: next shows the complement`);
    }
    ok(next.explanation.includes(answer), `${where}: next explanation quotes ${answer}`);
});
ok(records.length === 6, `expected 6 prompts, got ${records.length}`);
auditPrompts('sample-spaces-and-events', records, ok);

const res = report();
console.log(`sample-spaces-and-events: ${res.checks} checks, ${res.failures} failures, ${steps.length} steps`);
export default res;
