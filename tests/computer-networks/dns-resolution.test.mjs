/**
 * DNS Resolution — property test.
 *
 * A separate resolver model (closest enclosing cached zone, TTL expiry at
 * storedAt + ttl, referrals cached on receipt) replays random lookup sequences
 * and is compared with the page's steps: where each lookup starts, which
 * servers it queries in order, the answer, the remaining TTL handed back, and
 * the cache contents after every lookup. Then the predict prompt against that
 * model and against the next real step.
 */
import { loadPage, makeSuite, checkPromptShape, cleanStrings, rng, report, positionSpread, buttonTracker } from './harness.mjs';

/* best fixed button / label vs chance, per prompt type */
const BT = {};
const track = (kind, p) => (BT[kind] ??= buttonTracker()).add(p);


const { generateSteps, predictFor, randomLookups, RECORDS, TLDS, ZONES, NAMES, PRESETS } =
    loadPage('dns-resolution', ['generateSteps', 'predictFor', 'randomLookups', 'RECORDS', 'TLDS', 'ZONES', 'NAMES', 'PRESETS']);

function model(lookups) {
    const cache = new Map();                 // key -> { ttl, at, value }
    const ok = (k, now) => cache.has(k) && cache.get(k).at + cache.get(k).ttl > now;
    return lookups.map(({ name, at }) => {
        const labels = name.split('.');
        const tld = labels.at(-1), zone = labels.slice(-2).join('.');
        let start, chain;
        if (ok(`${name}|A`, at)) { start = 'cache'; chain = []; }
        else if (ok(`${zone}|NS`, at)) { start = ZONES[zone].server; chain = [start]; }
        else if (ok(`${tld}|NS`, at)) { start = TLDS[tld].server; chain = [start, ZONES[zone].server]; }
        else { start = 'root'; chain = ['root', TLDS[tld].server, ZONES[zone].server]; }
        for (const s of chain) {
            if (s === 'root') cache.set(`${tld}|NS`, { ttl: TLDS[tld].ttl, at, value: TLDS[tld].ns });
            else if (s.startsWith('tld')) cache.set(`${zone}|NS`, { ttl: ZONES[zone].ttl, at, value: ZONES[zone].ns });
            else cache.set(`${name}|A`, { ttl: RECORDS[name].ttl, at, value: RECORDS[name].ip });
        }
        const a = cache.get(`${name}|A`);
        return { start, chain, ip: a.value, ttlLeft: a.at + a.ttl - at, cache: new Map(cache) };
    });
}

const gen = makeSuite('resolver vs model');
const pred = makeSuite('predict prompts');
const positions = [];
const r = rng(1035);
const GAPS = [0, 1, 5, 20, 45, 59, 60, 61, 90, 119, 120, 121, 200, 299, 300, 301, 400, 599, 600, 3599, 3600, 4000, 86399, 86400, 90000, 172799, 172800, 200000];

/* `counted` runs feed the best-fixed-button measure: the presets plus the
   page's own Random lookups function, driven by the seeded RNG. The stress
   runs (boundary gaps, 1-7 lookups) only check correctness. */
const runs = PRESETS.map(p => ({ lookups: p.lookups, counted: true }));
for (let k = 0; k < 600; k++) runs.push({ counted: true, lookups: randomLookups(r) });
for (let k = 0; k < 600; k++) {
    let t = 0;
    runs.push({ counted: false, lookups: Array.from({ length: r.int(1, 7) }, (_, i) => {
        if (i) t += r.pick(GAPS);
        return { name: r.pick(NAMES), at: t };
    }) });
}
for (const { lookups, counted } of runs) {
    const tag = lookups.map(l => `${l.name}@${l.at}`).join(' ');
    gen.runs++; pred.runs++;
    const steps = generateSteps(lookups);
    const want = model(lookups);
    cleanStrings(steps.map(s => [s.explanation, s.msg?.label ?? '']), tag, gen);

    lookups.forEach((lk, i) => {
        const check = steps.find(s => s.lookupIdx === i && s.phase === 'check');
        const answer = steps.find(s => s.lookupIdx === i && s.phase === 'answer');
        const queried = steps.filter(s => s.lookupIdx === i && s.phase === 'query').map(s => s.msg.to);
        gen.eq(check.startAt, want[i].start, `${tag} #${i}: start`);
        gen.eq(queried, want[i].chain, `${tag} #${i}: servers queried`);
        gen.ok(answer.msg.label.startsWith(`A ${want[i].ip}  TTL ${want[i].ttlLeft}`), `${tag} #${i}: answer "${answer.msg.label}"`);
        gen.ok(want[i].ttlLeft > 0 && want[i].ttlLeft <= RECORDS[lk.name].ttl, `${tag} #${i}: ttl left ${want[i].ttlLeft}`);
        // cache after the lookup matches the model, entry for entry
        const got = Object.fromEntries(answer.cache.map(e => [e.key, [e.value, e.ttl, e.storedAt]]));
        const exp = Object.fromEntries([...want[i].cache].map(([key, v]) => [key, [v.value, v.ttl, v.at]]));
        gen.eq(got, exp, `${tag} #${i}: cache contents`);
        // cached answers cost only the stub hop
        if (want[i].start === 'cache') gen.eq(answer.elapsed, 4, `${tag} #${i}: cache hit latency`);
        else gen.ok(answer.elapsed > 4, `${tag} #${i}: latency`);
    });

    for (let i = 0; i + 1 < steps.length; i++) {
        const p = predictFor(steps[i], steps[i + 1]);
        // asked at every lookup except while the cache is still completely empty
        const isAsk = steps[i].phase === 'ask' && steps[i].cache.length > 0;
        pred.ok(Boolean(p) === isAsk, `${tag} step ${i}: prompt presence`);
        if (!p) continue;
        const where = `${tag} step ${i}`;
        checkPromptShape(p, where, pred);
        const li = steps[i].lookupIdx;
        const truth = want[li].start;
        const label = p.options[p.correct];
        const expected = truth === 'cache' ? 'Answers straight from its cache'
            : truth === 'root' ? 'A root server'
            : truth.startsWith('tld') ? `The .${lookups[li].name.split('.').at(-1)} TLD server`
            : `${ZONES[lookups[li].name.split('.').slice(-2).join('.')].ns} (authoritative)`;
        pred.eq(label, expected, `${where}: model`);
        pred.eq(steps[i + 1].startAt, truth, `${where}: next step`);
        // what the learner sees is the cache at the lookup's own clock
        pred.eq(steps[i].clock, lookups[li].at, `${where}: clock on screen`);
        if (counted) { positions.push(p.correct); track('start', p); }
    }
}
const spread = positionSpread(positions);
pred.ok(Object.keys(spread).length === 4, `every option should be right sometimes: ${JSON.stringify(spread)}`);
// the bar: never-think strategies score within 10 points of chance
for (const [k, t] of Object.entries(BT)) pred.ok(t.within(10), `${k}: ${t.report()}`);
const bad = report([gen, pred]);
console.log(`answer positions ${JSON.stringify(spread)}`);
for (const [k, t] of Object.entries(BT)) console.log(`buttons [${k}] ${t.report()}`);
process.exit(bad ? 1 : 0);
