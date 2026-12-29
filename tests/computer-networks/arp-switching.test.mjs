/**
 * ARP and Switching — property test.
 *
 * A separate model of RFC 826 ARP (target learns the asker; others only
 * refresh an entry they already hold; asker learns from the reply) and an
 * 802.1D learning switch (learn source, flood broadcast or unknown, forward
 * known, age out after 300 s) replays random traffic and is compared with the
 * page frame by frame: which frames exist, their addresses, flood vs forward,
 * which ports get a copy, who accepts, and both caches after every event.
 * Then both predict prompts against the model and the next step.
 */
import { loadPage, makeSuite, checkPromptShape, cleanStrings, rng, report, positionSpread, buttonTracker } from './harness.mjs';

/* best fixed button / label vs chance, per prompt type */
const BT = {};
const track = (kind, p) => (BT[kind] ??= buttonTracker()).add(p);


const { generateSteps, predictFor, HOSTS, MAC_AGING, ARP_TTL, PRESETS } =
    loadPage('arp-and-switching', ['generateSteps', 'predictFor', 'HOSTS', 'MAC_AGING', 'ARP_TTL', 'PRESETS']);
const BC = 'ff:ff:ff:ff:ff:ff';

function model(events, warm = false) {
    const H = Object.fromEntries(HOSTS.map(h => [h.id, h]));
    const mac2id = Object.fromEntries(HOSTS.map(h => [h.mac, h.id]));
    const sw = new Map();                     // mac -> {port, seen}
    const cache = Object.fromEntries(HOSTS.map(h => [h.id, new Map()]));
    if (warm) for (const h of HOSTS) for (const o of HOSTS) if (o.id !== h.id) cache[h.id].set(o.ip, { mac: o.mac, at: -120, self: false });
    const forwardedTo = new Set();            // MACs forwarded to since the switch last learned them
    let replyAskedOnce = false;
    const log = [];
    for (const { from, to, at } of events) {
        for (const [m, e] of [...sw]) if (at - e.seen >= MAC_AGING) sw.delete(m);
        for (const h of HOSTS) for (const [ip, e] of [...cache[h.id]]) if (at - e.at >= ARP_TTL) cache[h.id].delete(ip);
        const s = H[from], d = H[to];
        const frames = [];
        let arpedNow = false;
        const send = (kind, src, dstMac) => {
            if (!sw.has(src.mac)) forwardedTo.delete(src.mac);
            sw.set(src.mac, { port: src.port, seen: at });
            const known = dstMac !== BC && sw.has(dstMac);
            const outPorts = known ? [sw.get(dstMac).port] : HOSTS.map(h => h.port).filter(p => p !== src.port);
            /* Worth asking: every unicast flood. A forward only when it is news:
               the first frame to that MAC since it was learned — but never the data
               frame right after this event's own ARP exchange (the reply just taught
               the switch), and an ARP reply (always forwarded) once per run. */
            let ask = false;
            if (dstMac !== BC) {
                if (!known) ask = true;
                else if (!forwardedTo.has(dstMac)) {
                    if (kind === 'arp-rep') { ask = !replyAskedOnce; }
                    else ask = !arpedNow;
                }
                if (kind === 'arp-rep' && ask) replyAskedOnce = true;
            }
            if (known && kind === 'data') forwardedTo.add(dstMac);
            frames.push({ kind, src: src.mac, dst: dstMac, decision: known ? 'forward' : 'flood', outPorts, ask });
        };
        const entry = cache[s.id].get(d.ip);
        // worth asking: a cold or expired cache always; a warm one unless the sender fetched it itself < 300 s ago
        const askArp = !entry || !entry.self || at - entry.at >= 300;
        const asked = !entry;
        if (asked) {
            arpedNow = true;
            send('arp-req', s, BC);
            for (const h of HOSTS) {
                if (h.id === s.id) continue;
                if (h.id === d.id) cache[h.id].set(s.ip, { mac: s.mac, at, self: false });
                else if (cache[h.id].has(s.ip)) cache[h.id].set(s.ip, { ...cache[h.id].get(s.ip), mac: s.mac, at });
            }
            send('arp-rep', d, s.mac);
            cache[s.id].set(d.ip, { mac: d.mac, at, self: true });
        }
        send('data', s, d.mac);
        log.push({
            asked, askArp, frames,
            sw: [...sw].map(([m, e]) => `${m}@${e.port}`).sort(),
            caches: Object.fromEntries(HOSTS.map(h => [h.id, [...cache[h.id]].map(([ip, e]) => `${ip}=${e.mac}`).sort()])),
            mac2id,
        });
    }
    return log;
}

const gen = makeSuite('switch + ARP vs model');
const pred = makeSuite('predict prompts');
const pos = { arp: [], sw: [] };
const r = rng(826);
const ids = HOSTS.map(h => h.id);
const GAPS = [0, 1, 2, 5, 30, 299, 300, 301, 400, 1199, 1200, 1300];

/* `counted` runs feed the best-fixed-button measure: the presets plus traffic
   drawn exactly the way the page's Random traffic button draws it. The stress
   runs (longer, boundary gaps) only check correctness. */
const runs = PRESETS.map(p => ({ events: p.events, warm: Boolean(p.warmArp), counted: true }));
const PAGE_GAPS = [1, 2, 5, 30, 320, 400, 1300];
for (let k = 0; k < 600; k++) {
    let t = 0;
    const events = Array.from({ length: r.int(3, 4) }, (_, i) => {
        if (i) t += r.pick(PAGE_GAPS);
        const a = r.pick(ids); let b = a; while (b === a) b = r.pick(ids);
        return { from: a, to: b, at: t };
    });
    runs.push({ events, warm: r() < 0.5, counted: true });
}
for (let k = 0; k < 400; k++) {
    let t = 0;
    const events = Array.from({ length: r.int(1, 7) }, (_, i) => {
        if (i) t += r.pick(GAPS);
        const a = r.pick(ids); let b = a; while (b === a) b = r.pick(ids);
        return { from: a, to: b, at: t };
    });
    runs.push({ events, warm: r() < 0.5, counted: false });
}

for (const { events, warm, counted } of runs) {
    const tag = (warm ? 'warm ' : '') + events.map(e => `${e.from}>${e.to}@${e.at}`).join(' ');
    gen.runs++; pred.runs++;
    const steps = generateSteps(events, { warmArp: warm });
    const want = model(events, warm);
    cleanStrings(steps.map(s => s.explanation), tag, gen);

    events.forEach((ev, i) => {
        const mine = steps.filter(s => s.ei === i);
        const ins = mine.filter(s => s.phase === 'frame-in');
        const outs = mine.filter(s => s.phase === 'frame-out');
        const w = want[i];
        gen.eq(ins.length, w.frames.length, `${tag} #${i}: frame count`);
        gen.eq(outs.length, w.frames.length, `${tag} #${i}: frame-out count`);
        w.frames.forEach((f, k) => {
            const fin = ins[k]?.frame, fout = outs[k];
            if (!fin || !fout) return;
            gen.eq([fin.kind, fin.srcMac, fin.dstMac], [f.kind, f.src, f.dst], `${tag} #${i} frame ${k}: addresses`);
            gen.eq(fout.decision, f.decision, `${tag} #${i} frame ${k} (${f.kind}): decision`);
            const ports = fout.frames.map(x => HOSTS.find(h => h.id === x.to).port).sort();
            gen.eq(ports, [...f.outPorts].sort(), `${tag} #${i} frame ${k}: out ports`);
            // only the addressed host (or, for a broadcast, the target) takes it
            const takers = fout.frames.filter(x => ['accept', 'reply'].includes(x.outcome)).map(x => x.to);
            const meant = f.kind === 'arp-req' ? [ev.to] : f.kind === 'arp-rep' ? [ev.from] : [ev.to];
            gen.eq(takers, meant, `${tag} #${i} frame ${k}: receiver`);
        });
        const last = mine[mine.length - 1];
        gen.eq(last.table.map(e => `${e.mac}@${e.port}`).sort(), w.sw, `${tag} #${i}: MAC table`);
        gen.eq(Object.fromEntries(HOSTS.map(h => [h.id, last.arp[h.id].map(e => `${e.ip}=${e.mac}`).sort()])), w.caches, `${tag} #${i}: ARP caches`);
    });

    for (let i = 0; i + 1 < steps.length; i++) {
        const p = predictFor(steps[i], steps[i + 1]);
        const s = steps[i], n = steps[i + 1];
        // the model decides independently which steps are worth asking about
        const frameIdx = s.phase === 'frame-in' ? steps.filter((x, j) => j <= i && x.ei === s.ei && x.phase === 'frame-in').length - 1 : -1;
        const expect = s.phase === 'arp-check' ? want[s.ei].askArp
            : s.phase === 'frame-in' && s.frame.dstMac !== BC ? want[s.ei].frames[frameIdx].ask : false;
        pred.ok(Boolean(p) === expect, `${tag} step ${i} (${s.phase}): prompt presence`);
        if (!p) continue;
        const where = `${tag} step ${i}`;
        checkPromptShape(p, where, pred);
        if (s.phase === 'arp-check') {
            const asked = want[s.ei].asked;
            // what is on screen: does the sender's cache list the target IP?
            const target = HOSTS.find(h => h.id === s.dst);
            const onScreen = s.arp[s.src].some(e => e.ip === target.ip);
            pred.eq(asked, !onScreen, `${where}: screen vs model`);
            const saysYes = p.options[p.correct].startsWith('Yes');
            pred.eq(saysYes, asked, `${where}: model`);
            pred.eq(saysYes, n.frame.kind === 'arp-req', `${where}: next step`);
            if (counted) { pos.arp.push(p.correct); track('arp', p); }
        } else {
            const known = s.table.some(e => e.mac === s.frame.dstMac);
            const says = p.options[p.correct].startsWith('Forward') ? 'forward' : p.options[p.correct].startsWith('Flood') ? 'flood' : 'drop';
            pred.eq(says, known ? 'forward' : 'flood', `${where}: table on screen`);
            pred.eq(says, n.decision, `${where}: next step`);
            if (counted) { pos.sw.push(p.correct); track('switch', p); }
        }
    }
}
for (const [k, v] of Object.entries(pos)) pred.ok(Object.keys(positionSpread(v)).length >= 2, `${k} answers in one slot: ${JSON.stringify(positionSpread(v))}`);
// the bar: never-think strategies score within 10 points of chance
for (const [k, t] of Object.entries(BT)) pred.ok(t.within(10), `${k}: ${t.report()}`);
const bad = report([gen, pred]);
console.log(`answer positions ${JSON.stringify(Object.fromEntries(Object.entries(pos).map(([k, v]) => [k, positionSpread(v)])))}`);
for (const [k, t] of Object.entries(BT)) console.log(`buttons [${k}] ${t.report()}`);
process.exit(bad ? 1 : 0);
