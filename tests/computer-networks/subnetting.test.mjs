/**
 * Subnetting and CIDR — property test.
 *
 * Every number the page derives is recomputed with BigInt arithmetic on the
 * dotted strings (no bitwise operators, no shared helpers), for random
 * addresses at every prefix length from /0 to /32, and for the presets. Then the
 * three predict prompts against that and against the next real step, plus a
 * check that the network-address options are not always in the same slot.
 */
import { loadPage, makeSuite, checkPromptShape, cleanStrings, rng, report, positionSpread, buttonTracker } from './harness.mjs';

/* best fixed button / label vs chance, per prompt type */
const BT = {};
const track = (kind, p) => (BT[kind] ??= buttonTracker()).add(p);


const { generateSteps, predictFor, PRESETS } = loadPage('subnetting-and-cidr', ['generateSteps', 'predictFor', 'PRESETS']);

const big = (ip) => ip.split('.').reduce((a, o) => a * 256n + BigInt(o), 0n);
const dotted = (n) => [24n, 16n, 8n, 0n].map(s => String((n / 2n ** s) % 256n)).join('.');
function truth(ip, prefix, other) {
    const size = 2n ** BigInt(32 - prefix);
    const net = (big(ip) / size) * size;               // floor to the block start
    const bcast = net + size - 1n;
    const otherNet = (big(other) / size) * size;
    const usable = prefix === 32 ? 1n : prefix === 31 ? 2n : size - 2n;
    const first = prefix >= 31 ? net : net + 1n;
    const last = prefix === 32 ? net : prefix === 31 ? bcast : bcast - 1n;
    const maskVal = 2n ** 32n - size;
    return { net, bcast, otherNet, usable, first, last, size, maskVal, same: net === otherNet };
}

const gen = makeSuite('subnet maths vs BigInt');
const pred = makeSuite('predict prompts');
const pos = { network: [], count: [], same: [] };
const r = rng(1918);
const randIp = () => [r.int(0, 255), r.int(0, 255), r.int(0, 255), r.int(0, 255)].join('.');

const cases = PRESETS.map(p => ({ ...p }));
for (let k = 0; k < 1300; k++) {
    const prefix = k < 33 * 4 ? k % 33 : r.int(0, 32);
    const ip = randIp();
    // Half the time put B in A's own block, otherwise anywhere
    let other = randIp();
    if (r() < 0.5) {
        const t = truth(ip, prefix, ip);
        other = dotted(t.net + BigInt(Math.floor(r() * Number(t.size))));
    }
    cases.push({ ip, prefix, other });
}

for (const c of cases) {
    gen.runs++; pred.runs++;
    const tag = `${c.ip}/${c.prefix} vs ${c.other}`;
    const steps = generateSteps(c);
    const t = truth(c.ip, c.prefix, c.other);
    const s = steps[steps.length - 1];
    gen.eq(BigInt(s.mask), t.maskVal, `${tag}: mask`);
    gen.eq(BigInt(s.network), t.net, `${tag}: network`);
    gen.eq(BigInt(s.broadcast), t.bcast, `${tag}: broadcast`);
    gen.eq(BigInt(s.usable), t.usable, `${tag}: usable`);
    gen.eq([BigInt(s.first), BigInt(s.last)], [t.first, t.last], `${tag}: host range`);
    gen.eq(BigInt(s.otherNet), t.otherNet, `${tag}: B's network`);
    gen.eq(s.same, t.same, `${tag}: same subnet`);
    gen.eq(steps.map(x => x.stage), ['ip', 'mask', 'network', 'broadcast', 'range', 'other', 'compare', 'ruler'], `${tag}: stages`);
    cleanStrings(steps.map(x => x.explanation), tag, gen);
    // explanations quote the right dotted addresses
    gen.ok(steps[2].explanation.includes(dotted(t.net)), `${tag}: network explanation`);
    gen.ok(steps[6].explanation.includes(t.same ? 'Same subnet' : 'Different subnets'), `${tag}: compare explanation`);

    for (let i = 0; i + 1 < steps.length; i++) {
        const p = predictFor(steps[i], steps[i + 1]);
        const expectPrompt = ['mask', 'broadcast', 'other'].includes(steps[i].stage);
        pred.ok(Boolean(p) === expectPrompt, `${tag} step ${i} (${steps[i].stage}): prompt presence`);
        if (!p) continue;
        const where = `${tag} ${steps[i].stage}`;
        checkPromptShape(p, where, pred);
        const ans = p.options[p.correct];
        if (steps[i].stage === 'mask') {
            pred.eq(ans, dotted(t.net), `${where}: network`);
            pred.eq(ans, dotted(BigInt(steps[i + 1].network)), `${where}: next step`);
            pred.ok(p.options.includes(dotted(t.net)), `${where}: answer offered`);
            pos.network.push(p.correct); track('network', p);
        } else if (steps[i].stage === 'broadcast') {
            pred.eq(ans, Number(t.usable).toLocaleString(), `${where}: count`);
            pred.eq(ans, steps[i + 1].usable.toLocaleString(), `${where}: next step`);
            pos.count.push(p.correct); track('count', p);
        } else {
            pred.eq(p.correct, t.same ? 0 : 1, `${where}: same subnet`);
            pred.eq(p.correct, steps[i + 1].same ? 0 : 1, `${where}: next step`);
            pos.same.push(p.correct); track('same', p);
        }
    }
}
for (const [k, v] of Object.entries(pos)) {
    pred.ok(Object.keys(positionSpread(v)).length >= 2, `${k} answers always in one slot: ${JSON.stringify(positionSpread(v))}`);
}
const bad = report([gen, pred]);
console.log(`answer positions ${JSON.stringify(Object.fromEntries(Object.entries(pos).map(([k, v]) => [k, positionSpread(v)])))}`);
for (const [k, t] of Object.entries(BT)) console.log(`buttons [${k}] ${t.report()}`);
process.exit(bad ? 1 : 0);
