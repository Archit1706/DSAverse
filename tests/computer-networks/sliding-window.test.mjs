/**
 * Sliding Window Protocols — property test.
 *
 * An independent tick simulator (written from the protocol rules, not from the
 * page) is run on the same random loss patterns as the page's generateSteps,
 * and the two are compared tick by tick: base, next sequence number, packets
 * delivered, transmissions and retransmissions. Then invariants that hold for
 * any correct ARQ, and every predict prompt against ground truth and the next
 * real step.
 */
import { loadPage, makeSuite, checkPromptShape, cleanStrings, rng, report, positionSpread, buttonTracker } from './harness.mjs';

/* best fixed button / label vs chance, per prompt type */
const BT = {};
const track = (kind, p) => (BT[kind] ??= buttonTracker()).add(p);


const { generateSteps, predictFor, randomLosses, PRESETS, N_PACKETS, WINDOW, DELAY, TIMEOUT } =
    loadPage('sliding-window-protocols', ['generateSteps', 'predictFor', 'randomLosses', 'PRESETS', 'N_PACKETS', 'WINDOW', 'DELAY', 'TIMEOUT']);

/* Reference model. Kept deliberately plain: arrays of events, no shared code. */
function reference(mode, lostData, lostAck) {
    const n = N_PACKETS, W = mode === 'sw' ? 1 : WINDOW;
    const firstLossData = new Set(lostData), firstLossAck = new Set(lostAck);
    let base = 0, next = 0;
    const ackd = new Array(n).fill(false);
    let gbnTimer = -1;                     // tick the single timer was (re)started, -1 = off
    const srDeadline = new Array(n).fill(-1);
    let pending = [];                      // retransmission queue
    const tx = new Array(n).fill(0);
    let exp = 0, rb = 0;
    const buf = new Array(n).fill(false);
    const out = [];
    let wire = [];                         // {kind, seq, t0, dead}
    let txCount = 0, retxCount = 0;
    const trace = [];
    const ack = (a, t) => { const dead = firstLossAck.delete(a); wire.push({ kind: 'A', seq: a, t0: t, dead }); };

    for (let t = 0; t < 400; t++) {
        const here = wire.filter(w => !w.dead && w.t0 + DELAY === t);
        wire = wire.filter(w => !(w.t0 + DELAY === t) && !(w.dead && t - w.t0 >= 2));
        for (const w of here) {
            if (w.kind !== 'D') continue;
            const s = w.seq;
            if (mode === 'sr') {
                if (s >= rb && s < rb + W) { buf[s] = true; while (rb < n && buf[rb]) { out.push(rb); rb++; } ack(s, t); }
                else if (s < rb && s >= rb - W) ack(s, t);
            } else if (s === exp) { out.push(s); exp++; ack(s, t); }
            else if (exp > 0) ack(exp - 1, t);
        }
        for (const w of here) {
            if (w.kind !== 'A') continue;
            const a = w.seq;
            if (mode === 'sr') {
                if (a >= base && a < next && !ackd[a]) {
                    ackd[a] = true; srDeadline[a] = -1; pending = pending.filter(p => p !== a);
                    while (base < n && ackd[base]) base++;
                }
            } else if (a >= base) {
                base = a + 1; pending = pending.filter(p => p >= base);
                gbnTimer = base === next ? -1 : t;
            }
        }
        if (base < n) {
            if (mode === 'sr') {
                for (let s = base; s < next; s++) {
                    if (!ackd[s] && srDeadline[s] >= 0 && t >= srDeadline[s]) { srDeadline[s] = -1; if (!pending.includes(s)) pending.push(s); }
                }
            } else if (gbnTimer >= 0 && t >= gbnTimer + TIMEOUT) {
                pending = []; for (let s = base; s < next; s++) pending.push(s);
                gbnTimer = t;
            }
        }
        let s = null, re = false;
        if (pending.length) { s = pending.shift(); re = true; }
        else if (next < base + W && next < n) s = next++;
        if (s !== null) {
            const dead = firstLossData.delete(s);
            wire.push({ kind: 'D', seq: s, t0: t, dead });
            tx[s]++; txCount++;
            if (re || tx[s] > 1) retxCount++;
            if (mode === 'sr') srDeadline[s] = t + TIMEOUT;
            else if (gbnTimer < 0) gbnTimer = t;
        }
        trace.push({ t, base, next, delivered: out.length, txCount, retxCount });
        if (base >= n) break;
    }
    return { trace, out };
}

const sim = makeSuite('generator vs reference');
const inv = makeSuite('ARQ invariants');
const pred = makeSuite('predict prompts');
const positions = { timeout: [], base: [] };
const r = rng(20261020);

/* `counted` cases feed the best-fixed-button measure: every preset and the
   page's own Random losses (driven by the seeded RNG) under all three
   protocols. The stress cases (0-3 data losses, 0-2 ACK losses) only check
   correctness. */
const cases = [];
for (const mode of ['sw', 'gbn', 'sr']) {
    for (const pr of PRESETS) cases.push({ mode, lostData: pr.lostData, lostAck: pr.lostAck, counted: true });
    for (let k = 0; k < 300; k++) cases.push({ mode, ...randomLosses(r), counted: true });
    for (let k = 0; k < 140; k++) {
        const pick = () => r.int(0, N_PACKETS - 1);
        const ld = [...new Set(Array.from({ length: r.int(0, 3) }, pick))].sort((a, b) => a - b);
        const la = [...new Set(Array.from({ length: r.int(0, 2) }, pick))].sort((a, b) => a - b);
        cases.push({ mode, lostData: ld, lostAck: la, counted: false });
    }
}

const retxByLoss = {};
for (const c of cases) {
    sim.runs++; inv.runs++; pred.runs++;
    const steps = generateSteps(c);
    const ref = reference(c.mode, c.lostData, c.lostAck);
    const ticks = steps.filter(s => s.t >= 0);
    const tag = `${c.mode} drop=${JSON.stringify(c.lostData)} ack=${JSON.stringify(c.lostAck)}`;

    sim.eq(ticks.length, ref.trace.length, `${tag}: tick count`);
    for (let i = 0; i < Math.min(ticks.length, ref.trace.length); i++) {
        const a = ticks[i], b = ref.trace[i];
        sim.eq([a.t, a.base, a.nextSeq, a.delivered.length, a.transmissions, a.retransmissions],
            [b.t, b.base, b.next, b.delivered, b.txCount, b.retxCount], `${tag} t=${b.t}`);
    }

    // invariants
    const last = steps[steps.length - 1];
    inv.eq(last.delivered, Array.from({ length: N_PACKETS }, (_, i) => i), `${tag}: delivered exactly once, in order`);
    inv.ok(last.done === true, `${tag}: finished`);
    let prevBase = 0;
    for (const s of ticks) {
        const W = c.mode === 'sw' ? 1 : WINDOW;
        inv.ok(s.base >= prevBase, `${tag} t=${s.t}: base went backwards`);
        inv.ok(s.nextSeq - s.base <= W, `${tag} t=${s.t}: ${s.nextSeq - s.base} outstanding > window ${W}`);
        if (c.mode !== 'sr') inv.ok(!s.receiverCells.includes('buffered'), `${tag} t=${s.t}: ${c.mode} receiver buffered`);
        prevBase = s.base;
        cleanStrings(s.events, `${tag} t=${s.t} events`, inv);
        for (const f of s.flight) inv.ok(f.frac >= 0 && f.frac <= 1, `${tag} t=${s.t}: frac ${f.frac}`);
    }
    if (!c.lostData.length && !c.lostAck.length) inv.eq(last.retransmissions, 0, `${tag}: no loss, no retransmission`);
    const key = JSON.stringify([c.lostData, c.lostAck]);
    (retxByLoss[key] ??= {})[c.mode] = last.retransmissions;

    // prompts
    let timeoutSeen = false;
    for (let i = 0; i + 1 < steps.length; i++) {
        const p = predictFor(steps[i], steps[i + 1]);
        /* A timeout is asked about only the first time in a run it is a real
           choice (one timer expiring, more than one packet outstanding);
           worked out here from the step stream, not read from the page. */
        if (steps[i + 1].timeout && c.mode !== 'sw') {
            const st = steps[i], nx = steps[i + 1];
            const eligible = nx.timeout.expired.length === 1 && st.nextSeq - 1 > st.base;
            const expectAsk = eligible && !timeoutSeen;
            if (expectAsk) timeoutSeen = true;
            pred.eq(Boolean(p), expectAsk, `${tag} step ${i}: timeout prompt presence`);
        }
        if (!p) continue;
        const where = `${tag} step ${i}`;
        checkPromptShape(p, where, pred);
        const step = steps[i], next = steps[i + 1];
        if (next.timeout && step.mode !== 'sw' && /expires on the next tick/.test(p.question)) {
            // ground truth from the rules: GBN resends everything outstanding, SR only the expired one
            const truth = step.mode === 'gbn'
                ? `Packets ${step.base}–${step.nextSeq - 1}`
                : `Only packet ${next.timeout.expired[0]}`;
            pred.eq(p.options[p.correct], truth, `${where}: timeout answer`);
            // the timer on screen really reads 1
            const tm = step.timers.find(x => x.seq === next.timeout.expired[0]);
            pred.ok(tm && tm.left === 1, `${where}: timer on screen is not at 1`);
            // and the next real step queued exactly that
            const resent = [...next.queue];
            const sentNow = next.flight.find(f => f.kind === 'data' && f.sentAt === next.t);
            if (sentNow) resent.unshift(sentNow.seq);
            const want = step.mode === 'gbn'
                ? Array.from({ length: step.nextSeq - step.base }, (_, k) => step.base + k)
                : [next.timeout.expired[0]];
            pred.eq(resent.sort((a, b) => a - b), want, `${where}: next step's retransmissions`);
            if (c.counted) { positions.timeout.push(p.correct); track('timeout', p); }
        } else {
            // ACK prompt: the ACKs it names are on screen one tick from the sender
            const arriving = next.ackArrivals;
            const nearSender = step.flight.filter(f => f.kind === 'ack' && !f.lost && f.sentAt + DELAY === next.t).map(f => f.seq);
            pred.eq(nearSender.sort((a, b) => a - b), [...arriving].sort((a, b) => a - b), `${where}: named ACKs are the ones about to arrive`);
            // independent base: cumulative for SW/GBN, first un-ACKed for SR
            let truth = step.base;
            if (step.mode === 'sr') {
                const done = new Set(step.senderCells.map((c2, k) => (c2 === 'acked' ? k : -1)).filter(k => k >= 0));
                for (const a of arriving) if (a >= step.base && a < step.nextSeq) done.add(a);
                while (truth < N_PACKETS && done.has(truth)) truth++;
            } else {
                for (const a of arriving) if (a >= truth) truth = a + 1;
            }
            pred.eq(next.base, truth, `${where}: reference base`);
            const label = p.options[p.correct];
            pred.ok(label.includes(String(truth)) || (truth >= N_PACKETS && /past the end/.test(label)), `${where}: answer "${label}" vs base ${truth}`);
            if (c.counted) { positions.base.push(p.correct); track('base', p); }
        }
    }
}

/* With only data losses, Selective Repeat never resends more than Go-Back-N.
   (With ACK losses it can: a lost individual ACK forces SR to resend, while a
   later cumulative ACK silently covers it for GBN — the first run of this test
   found exactly that, and the page now says so.) And with no data loss and the
   last packet's ACK intact, GBN resends nothing at all. */
for (const [key, m] of Object.entries(retxByLoss)) {
    const [ld, la] = JSON.parse(key);
    if (!la.length && m.sr != null && m.gbn != null) inv.ok(m.sr <= m.gbn, `losses ${key}: SR resent ${m.sr} > GBN ${m.gbn}`);
    if (!ld.length && !la.includes(N_PACKETS - 1) && m.gbn != null) inv.eq(m.gbn, 0, `losses ${key}: GBN should absorb lost ACKs`);
    if (!ld.length && la.length && m.sr != null) inv.ok(m.sr >= 1, `losses ${key}: SR should resend for a lost ACK`);
}
pred.ok(Object.keys(positionSpread(positions.timeout)).length >= 2, `timeout answers always at one position: ${JSON.stringify(positionSpread(positions.timeout))}`);
pred.ok(Object.keys(positionSpread(positions.base)).length >= 3, `base answers concentrated: ${JSON.stringify(positionSpread(positions.base))}`);

// the bar: never-think strategies score within 10 points of chance
for (const [k, t] of Object.entries(BT)) pred.ok(t.within(10), `${k}: ${t.report()}`);
const bad = report([sim, inv, pred]);
console.log(`answer positions — timeout ${JSON.stringify(positionSpread(positions.timeout))}, base ${JSON.stringify(positionSpread(positions.base))}`);
for (const [k, t] of Object.entries(BT)) console.log(`buttons [${k}] ${t.report()}`);
process.exit(bad ? 1 : 0);
